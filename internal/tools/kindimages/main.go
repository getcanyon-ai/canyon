// Command kindimages prints the images the Kubernetes objects in its YAML files run, one a line, sorted, each once
// (#311): every container's, init container's and ephemeral container's image, at any depth of any document, and the
// Postgres image CloudNativePG's operator setting POSTGRES_IMAGE_NAME names, which a Cluster with no imageName runs. "-"
// reads standard input. .github/kind/platform.sh holds .github/kind/images.txt, the images it pulls before it applies
// the hand-off's platform, to what this prints of the pinned manifests and the rendered chart.
package main

import (
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"slices"

	"gopkg.in/yaml.v3"
)

func main() {
	log.SetFlags(0)
	images, err := imagesOf(os.Args[1:], os.Stdin)
	if err != nil {
		log.Fatalf("kindimages: %v", err)
	}
	for _, image := range images {
		fmt.Println(image)
	}
}

// imagesOf reads each file's documents and answers the images they run, sorted, each once.
func imagesOf(paths []string, stdin io.Reader) ([]string, error) {
	var images []string
	for _, p := range paths {
		r := stdin
		if p != "-" {
			f, err := os.Open(p) //nolint:gosec // a manifest the caller names
			if err != nil {
				return nil, err
			}
			defer func() { _ = f.Close() }()
			r = f
		}
		dec := yaml.NewDecoder(r)
		for {
			var doc yaml.Node
			err := dec.Decode(&doc)
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				return nil, fmt.Errorf("%s: %w", p, err)
			}
			walk(&doc, func(image string) { images = append(images, image) })
		}
	}
	slices.Sort(images)
	return slices.Compact(images), nil
}

// walk calls add with the image of each container a node holds: a list under containers, initContainers or
// ephemeralContainers, each item's image; and POSTGRES_IMAGE_NAME's value. A schema's own containers property, a
// mapping, names none.
func walk(n *yaml.Node, add func(string)) {
	if n.Kind == yaml.MappingNode {
		for i := 0; i+1 < len(n.Content); i += 2 {
			key, value := n.Content[i], n.Content[i+1]
			if key.Value == "POSTGRES_IMAGE_NAME" && value.Kind == yaml.ScalarNode && value.Value != "" {
				add(value.Value)
			}
			if slices.Contains([]string{"containers", "initContainers", "ephemeralContainers"}, key.Value) && value.Kind == yaml.SequenceNode {
				for _, c := range value.Content {
					if image := field(c, "image"); image != "" {
						add(image)
					}
				}
			}
		}
	}
	for _, c := range n.Content {
		walk(c, add)
	}
}

// field is the string value of a mapping's key, "" when it has none.
func field(n *yaml.Node, key string) string {
	if n.Kind != yaml.MappingNode {
		return ""
	}
	for i := 0; i+1 < len(n.Content); i += 2 {
		if n.Content[i].Value == key && n.Content[i+1].Kind == yaml.ScalarNode {
			return n.Content[i+1].Value
		}
	}
	return ""
}
