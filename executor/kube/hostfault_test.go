package kube

import (
	"archive/tar"
	"bytes"
	"errors"
	"fmt"
	"io"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/util/validation/field"
	dynamicfake "k8s.io/client-go/dynamic/fake"
	"k8s.io/client-go/kubernetes/fake"
	k8stesting "k8s.io/client-go/testing"

	"github.com/getcanyon-ai/canyon/executor"
)

// buildOf runs a /build of tree on e: its error, nil when it built.
func buildOf(t *testing.T, e *Executor, tree []byte) error {
	t.Helper()
	_, err := e.Build(t.Context(), executor.BuildRequest{App: "claims-portal", Package: "pkg_7d3e8f"}, bytes.NewReader(tree), io.Discard)
	return err
}

// The Kubernetes executor's own /build faults are Canyon's, never the package's (#2537): each is HostFailed,
// which the handler streams with own: true, so the run records error.
func TestTheClustersOwnBuildFaultsAreCanyons(t *testing.T) {
	for name, c := range map[string]struct {
		fault func(t *testing.T, e *Executor, dc *dynamicfake.FakeDynamicClient)
		says  string
	}{
		"not watching Builds": {func(_ *testing.T, e *Executor, _ *dynamicfake.FakeDynamicClient) { e.watch = nil }, "not watching Builds"},
		"the ClusterBuilder with no image yet": {func(t *testing.T, _ *Executor, dc *dynamicfake.FakeDynamicClient) {
			cb, err := dc.Resource(clusterBuilderGVR).Get(t.Context(), "canyon", metav1.GetOptions{})
			if err == nil {
				err = unstructured.SetNestedField(cb.Object, "", "status", "latestImage")
			}
			if err == nil {
				_, err = dc.Resource(clusterBuilderGVR).Update(t.Context(), cb, metav1.UpdateOptions{})
			}
			if err != nil {
				t.Fatal(err)
			}
		}, "has no image yet"},
		"the registry refusing the source image": {func(_ *testing.T, e *Executor, _ *dynamicfake.FakeDynamicClient) {
			gone := httptest.NewServer(nil)
			gone.Close()
			e.Registry = strings.TrimPrefix(gone.URL, "http://")
		}, "source image"},
		"the Build not created": {func(_ *testing.T, _ *Executor, dc *dynamicfake.FakeDynamicClient) {
			dc.PrependReactor("create", "builds", func(k8stesting.Action) (bool, runtime.Object, error) {
				return true, nil, errors.New(`admission webhook "validation.webhook.kpack.io" denied the request`)
			})
		}, "denied the request"},
	} {
		t.Run(name, func(t *testing.T) {
			e, dc, _ := kpackCluster(t, "True", "")
			c.fault(t, e, dc)
			err := buildOf(t, e, tree(t))
			var host *executor.HostFailed
			if !errors.As(err, &host) || !strings.Contains(err.Error(), c.says) {
				t.Fatalf("%v, want Canyon's own failure saying %q", err, c.says)
			}
		})
	}
}

// A Build whose create the cluster's API refuses for its build values, too large or a name it won't take, is the
// user's to change, never Canyon's (#2550): no HostFailed, and the line says the build values were refused.
func TestABuildRefusedForItsValuesIsNotCanyons(t *testing.T) {
	for name, refusal := range map[string]error{
		"too large": apierrors.NewRequestEntityTooLargeError("limit is 3145728"),
		"invalid": apierrors.NewInvalid(schema.GroupKind{Group: "kpack.io", Kind: "Build"}, "claims-portal-x",
			field.ErrorList{field.Invalid(field.NewPath("spec", "env").Index(0).Child("name"), "CNB_X", "not allowed")}),
	} {
		t.Run(name, func(t *testing.T) {
			e, dc, _ := kpackCluster(t, "True", "")
			dc.PrependReactor("create", "builds", func(k8stesting.Action) (bool, runtime.Object, error) { return true, nil, refusal })
			err := buildOf(t, e, tree(t))
			var host *executor.HostFailed
			if err == nil || errors.As(err, &host) || !strings.HasPrefix(err.Error(), "the cluster refused the build values: ") ||
				!strings.Contains(err.Error(), refusal.Error()) {
				t.Fatalf("%v (read as the host's: %t), want the build values refused, naming %q", err, errors.As(err, &host), refusal)
			}
		})
	}
}

// A Build deleted before it ended is the cluster's, never the package's (#2537): kpack never says it failed.
func TestABuildDeletedBeforeItEndedIsCanyons(t *testing.T) {
	e, dc, _ := kpackCluster(t, "Unknown", "")
	ctx := t.Context()
	go func() { // the Build, once created, deleted as someone would: read through the fake's API, never its reactor's slice
		for ctx.Err() == nil {
			if list, err := dc.Resource(buildGVR).Namespace(BuildNamespace).List(ctx, metav1.ListOptions{}); err == nil && len(list.Items) > 0 &&
				dc.Tracker().Delete(buildGVR, BuildNamespace, list.Items[0].GetName()) == nil {
				return
			}
			time.Sleep(10 * time.Millisecond)
		}
	}()
	err := buildOf(t, e, tree(t))
	var host *executor.HostFailed
	if !errors.As(err, &host) || !strings.Contains(err.Error(), "deleted before it finished") {
		t.Fatalf("%v, want Canyon's own failure", err)
	}
}

// The package's own /build failures stay the package's on Kubernetes too (#2537): its build step exiting, kpack's
// own failure with no step to name, and a tree the check refuses are never HostFailed.
func TestThePackagesOwnBuildFailuresStayItsOnKubernetes(t *testing.T) {
	for name, c := range map[string]struct {
		succeeded, message string
		withPod            bool
		tree               []byte
		says               string
	}{
		"its build step exits":     {"False", "", true, nil, "the build step exited 1"},
		"kpack failing, no step":   {"False", "pod evicted", false, nil, "pod evicted"},
		"a tree escaping its root": {"True", "", true, tarOf(t, &tar.Header{Name: "../x", Typeflag: tar.TypeReg, Mode: 0o644, Size: 1}), "escapes the tree"},
	} {
		t.Run(name, func(t *testing.T) {
			e, _, _ := kpackClusterPod(t, c.succeeded, c.message, c.withPod)
			src := c.tree
			if src == nil {
				src = tree(t)
			}
			err := buildOf(t, e, src)
			var host *executor.HostFailed
			if err == nil || errors.As(err, &host) || !strings.Contains(err.Error(), c.says) {
				t.Fatalf("%v (read as the host's: %t), want the package's own failure saying %q", err, errors.As(err, &host), c.says)
			}
		})
	}
}

// A lifecycle step of Canyon's own exiting is Canyon's failure, never the package's (#511): analyze, restore and
// export read and write Canyon's registry and build cache, never the app's code, so one dying under a build (a
// spot node reclaimed mid-step) is HostFailed and the run tells the agent to run it again, the code unchanged.
// Detect and build exiting stay the package's, as does kpack failing with no step to name (#2537, above).
func TestALifecycleStepOfCanyonsOwnExitingIsCanyons(t *testing.T) {
	lifecycle := []string{"prepare", "analyze", "detect", "restore", "build", "export", "completion"}
	for _, c := range []struct {
		step  string
		code  int32
		owned bool
	}{
		{"analyze", 1, true},
		{"restore", 1, true},
		{"export", 62, true},
		{"detect", 1, false},
		{"build", 51, false},
	} {
		t.Run(c.step, func(t *testing.T) {
			e, _, _ := kpackCluster(t, "False", "Build failed")
			pods := e.Client.(*fake.Clientset)
			pods.PrependReactor("get", "pods", func(a k8stesting.Action) (bool, runtime.Object, error) {
				if a.GetSubresource() != "" { // the step's log: the cluster's own reactor answers it
					return false, nil, nil
				}
				p := &corev1.Pod{ObjectMeta: metav1.ObjectMeta{Name: a.(k8stesting.GetAction).GetName(), Namespace: BuildNamespace}}
				for _, s := range lifecycle { // each step before the failed one exited 0, and none ran after it
					p.Spec.InitContainers = append(p.Spec.InitContainers, corev1.Container{Name: s})
					var st corev1.ContainerState
					switch {
					case s == c.step:
						st.Terminated = &corev1.ContainerStateTerminated{ExitCode: c.code}
					case slices.Index(lifecycle, s) < slices.Index(lifecycle, c.step):
						st.Terminated = &corev1.ContainerStateTerminated{}
					default:
						st.Waiting = &corev1.ContainerStateWaiting{}
					}
					p.Status.InitContainerStatuses = append(p.Status.InitContainerStatuses, corev1.ContainerStatus{Name: s, State: st})
				}
				p.Status.Phase = corev1.PodFailed
				return true, p, nil
			})
			err := buildOf(t, e, tree(t))
			var host *executor.HostFailed
			if says := fmt.Sprintf("the %s step exited %d", c.step, c.code); err == nil || err.Error() != says || errors.As(err, &host) != c.owned {
				t.Fatalf("%v (read as Canyon's: %t), want %q, Canyon's: %t", err, errors.As(err, &host), says, c.owned)
			}
		})
	}
}

// A failed Build whose pod Kubernetes took away — its DisruptionTarget condition True: a spot node reclaimed, a
// drain, an eviction — is Canyon's failure whatever step it was in, its line naming the pod and the condition's own
// words; the same step exiting on a pod without the condition, or with it False, stays the package's (#520, #2537).
// So does a kubelet's node-pressure eviction, which sets the condition too (TerminationByKubelet) but the pod's
// status.reason Evicted, where a node shutting down sets Terminated: a build that fills its node's disk is the
// package's, never a run-it-again.
func TestABuildPodKubernetesTookIsCanyons(t *testing.T) {
	taken := func(status corev1.ConditionStatus, reason, message string) *corev1.PodCondition {
		return &corev1.PodCondition{Type: corev1.DisruptionTarget, Status: status, Reason: reason, Message: message}
	}
	for name, c := range map[string]struct {
		step  string
		code  int32
		why   string // the pod's status.reason
		cond  *corev1.PodCondition
		owned bool
		says  string // the line; owned, its end after the pod's name
	}{
		"its build step, its node shutting down": {"build", 143, "Terminated", taken(corev1.ConditionTrue, corev1.PodReasonTerminationByKubelet, "Pod was terminated in response to imminent node shutdown."), true,
			" away: Pod was terminated in response to imminent node shutdown. (TerminationByKubelet)"},
		"detect, evicted":                        {"detect", 137, "", taken(corev1.ConditionTrue, "EvictionByEvictionAPI", "Eviction API: evicting"), true, " away: Eviction API: evicting (EvictionByEvictionAPI)"},
		"its build step, its node short of disk": {"build", 137, "Evicted", taken(corev1.ConditionTrue, corev1.PodReasonTerminationByKubelet, "The node was low on resource: ephemeral-storage. Threshold quantity: 2Gi, available: 1Gi. "), false, "the build step exited 137"},
		"its build step, no condition":           {"build", 143, "", nil, false, "the build step exited 143"},
		"its build step, the condition False":    {"build", 143, "", taken(corev1.ConditionFalse, "EvictionByEvictionAPI", ""), false, "the build step exited 143"},
	} {
		t.Run(name, func(t *testing.T) {
			e, _, _ := kpackCluster(t, "False", "Build failed")
			e.Client.(*fake.Clientset).PrependReactor("get", "pods", func(a k8stesting.Action) (bool, runtime.Object, error) {
				if a.GetSubresource() != "" { // the step's log: the cluster's own reactor answers it
					return false, nil, nil
				}
				p := &corev1.Pod{ObjectMeta: metav1.ObjectMeta{Name: "canyon-build-pod", Namespace: BuildNamespace}}
				p.Spec.InitContainers = []corev1.Container{{Name: c.step}}
				p.Status.InitContainerStatuses = []corev1.ContainerStatus{{Name: c.step, State: corev1.ContainerState{Terminated: &corev1.ContainerStateTerminated{ExitCode: c.code}}}}
				p.Status.Phase, p.Status.Reason = corev1.PodFailed, c.why
				if c.cond != nil {
					p.Status.Conditions = []corev1.PodCondition{*c.cond}
				}
				return true, p, nil
			})
			err := buildOf(t, e, tree(t))
			var host *executor.HostFailed
			said := err != nil && (err.Error() == c.says || c.owned && strings.HasPrefix(err.Error(), "Kubernetes took the build pod ") && strings.HasSuffix(err.Error(), c.says))
			if !said || errors.As(err, &host) != c.owned {
				t.Fatalf("%v (read as Canyon's: %t), want %q, Canyon's: %t", err, errors.As(err, &host), c.says, c.owned)
			}
		})
	}
}
