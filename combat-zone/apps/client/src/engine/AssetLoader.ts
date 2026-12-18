import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";

export class AssetLoader {
  private readonly gltfLoader = new GLTFLoader();

  async loadGLTF(url: string, signal?: AbortSignal): Promise<GLTF> {
    const response = await fetch(url, { signal });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} while fetching ${url}`);
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("text/html")) {
      throw new Error(`Asset not found at ${url} (received HTML fallback)`);
    }

    const buffer = await response.arrayBuffer();
    if (signal?.aborted) {
      throw new DOMException("Asset load aborted", "AbortError");
    }

    return await new Promise<GLTF>((resolve, reject) => {
      this.gltfLoader.parse(
        buffer,
        "",
        (gltf) => resolve(gltf),
        (error) => reject(error)
      );
    });
  }
}
