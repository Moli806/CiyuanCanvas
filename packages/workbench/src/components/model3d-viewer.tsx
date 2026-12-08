import { Box, LoaderCircle, RotateCcw, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { readMediaBlob } from "@workbench/services/file-storage";

type Model3DSource = {
    storageKey?: string;
    url?: string;
    signal?: AbortSignal;
};

export function Model3DViewer({ source, className }: { source: Model3DSource; className?: string }) {
    const containerRef = useRef<HTMLDivElement>(null);
    const controlsRef = useRef<{
        reset: () => void;
        setAutoRotate: (enabled: boolean) => void;
        setWireframe: (enabled: boolean) => void;
    } | null>(null);

    const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
    const [errorText, setErrorText] = useState("");
    const [autoRotate, setAutoRotate] = useState(true);
    const [wireframe, setWireframe] = useState(false);

    useEffect(() => {
        controlsRef.current?.setAutoRotate(autoRotate);
    }, [autoRotate]);

    useEffect(() => {
        controlsRef.current?.setWireframe(wireframe);
    }, [wireframe]);

    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;
        const abort = new AbortController();
        const signal = source.signal ? AbortSignal.any([source.signal, abort.signal]) : abort.signal;
        let disposed = false;
        let rafId = 0;
        let objectUrlToRevoke = "";
        let cleanupScene: (() => void) | null = null;

        setStatus("loading");
        setErrorText("");

        void (async () => {
            try {
                const [THREE, { GLTFLoader }, { OrbitControls }] = await Promise.all([
                    import("three"),
                    import("three/examples/jsm/loaders/GLTFLoader.js"),
                    import("three/examples/jsm/controls/OrbitControls.js"),
                ]);
                if (signal.aborted || disposed) return;

                let arrayBuffer: ArrayBuffer;
                if (source.storageKey) {
                    const blob = await readMediaBlob(source.storageKey, source.url, { signal });
                    if (signal.aborted || disposed) return;
                    arrayBuffer = await blob.arrayBuffer();
                } else if (source.url) {
                    const response = await fetch(source.url, { signal, credentials: "omit" });
                    if (!response.ok) throw new Error(`HTTP ${response.status}`);
                    arrayBuffer = await response.arrayBuffer();
                } else {
                    throw new Error("缺少 3D 模型资源地址");
                }
                if (signal.aborted || disposed) return;

                const width = Math.max(240, container.clientWidth || 440);
                const height = Math.max(200, container.clientHeight || 320);

                const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
                renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
                renderer.setSize(width, height);
                renderer.outputColorSpace = THREE.SRGBColorSpace;
                renderer.domElement.style.display = "block";
                renderer.domElement.style.width = "100%";
                renderer.domElement.style.height = "100%";
                container.replaceChildren(renderer.domElement);

                const scene = new THREE.Scene();
                const camera = new THREE.PerspectiveCamera(42, width / height, 0.01, 100);

                const ambient = new THREE.AmbientLight(0xffffff, 1.15);
                const hemi = new THREE.HemisphereLight(0xf8fafc, 0x334155, 0.9);
                const keyLight = new THREE.DirectionalLight(0xffffff, 1.6);
                keyLight.position.set(3, 5, 4);
                const fillLight = new THREE.DirectionalLight(0xe2e8f0, 0.7);
                fillLight.position.set(-4, -2, -3);
                scene.add(ambient, hemi, keyLight, fillLight);

                const controls = new OrbitControls(camera, renderer.domElement);
                controls.enableDamping = true;
                controls.dampingFactor = 0.08;
                controls.autoRotate = autoRotate;
                controls.autoRotateSpeed = 1.6;

                const loader = new GLTFLoader();
                const gltf = await new Promise<{ scene: import("three").Group }>((resolve, reject) => {
                    loader.parse(arrayBuffer, "", resolve, reject);
                });
                if (signal.aborted || disposed) {
                    renderer.dispose();
                    return;
                }

                const modelRoot = gltf.scene;
                const box = new THREE.Box3().setFromObject(modelRoot);
                const size = box.getSize(new THREE.Vector3());
                const center = box.getCenter(new THREE.Vector3());
                const maxDim = Math.max(size.x, size.y, size.z, 0.001);
                const scale = 2.0 / maxDim;
                modelRoot.scale.setScalar(scale);
                modelRoot.position.copy(center).multiplyScalar(-scale);
                scene.add(modelRoot);

                const resetCamera = () => {
                    camera.position.set(2.2, 1.5, 2.4);
                    controls.target.set(0, 0, 0);
                    controls.update();
                };
                resetCamera();

                const applyWireframe = (enabled: boolean) => {
                    modelRoot.traverse((child) => {
                        const mesh = child as { isMesh?: boolean; material?: unknown };
                        if (!mesh.isMesh || !mesh.material) return;
                        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
                        for (const mat of materials) {
                            if (mat && typeof mat === "object" && "wireframe" in mat) {
                                (mat as { wireframe: boolean }).wireframe = enabled;
                            }
                        }
                    });
                };
                applyWireframe(wireframe);

                controlsRef.current = {
                    reset: resetCamera,
                    setAutoRotate: (enabled) => {
                        controls.autoRotate = enabled;
                    },
                    setWireframe: applyWireframe,
                };

                const observer = new ResizeObserver(() => {
                    if (!container || disposed) return;
                    const nextW = Math.max(200, container.clientWidth);
                    const nextH = Math.max(180, container.clientHeight);
                    camera.aspect = nextW / nextH;
                    camera.updateProjectionMatrix();
                    renderer.setSize(nextW, nextH);
                });
                observer.observe(container);

                const tick = () => {
                    if (disposed) return;
                    controls.update();
                    renderer.render(scene, camera);
                    rafId = window.requestAnimationFrame(tick);
                };
                tick();

                cleanupScene = () => {
                    observer.disconnect();
                    controls.dispose();
                    modelRoot.traverse((child) => {
                        const mesh = child as { isMesh?: boolean; geometry?: { dispose: () => void }; material?: unknown };
                        if (!mesh.isMesh) return;
                        mesh.geometry?.dispose();
                        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
                        for (const mat of materials) {
                            if (mat && typeof mat === "object" && "dispose" in mat) {
                                (mat as { dispose: () => void }).dispose();
                            }
                        }
                    });
                    renderer.dispose();
                    if (container.contains(renderer.domElement)) {
                        renderer.domElement.remove();
                    }
                };

                setStatus("ready");
            } catch (error) {
                if (signal.aborted || disposed) return;
                console.error("[model3d-viewer]", error);
                setErrorText(error instanceof Error && error.message ? error.message : "3D 渲染器初始化失败");
                setStatus("error");
            }
        })();

        return () => {
            disposed = true;
            abort.abort();
            controlsRef.current = null;
            if (rafId) window.cancelAnimationFrame(rafId);
            cleanupScene?.();
            if (objectUrlToRevoke) URL.revokeObjectURL(objectUrlToRevoke);
        };
    }, [source.storageKey, source.url]);

    return (
        <div className={cn("relative h-[300px] w-full overflow-hidden bg-gradient-to-b from-muted/50 to-muted/20", className)}>
            <div ref={containerRef} className="size-full" />
            {status === "loading" ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
                    <LoaderCircle className="size-5 animate-spin" />
                    <span>正在加载 3D 模型预览…</span>
                </div>
            ) : null}
            {status === "error" ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-xs text-muted-foreground">
                    <Box className="size-6 opacity-70" />
                    <span>3D 实时预览暂不可用（{errorText || "请直接下载 .glb 查看"}）</span>
                </div>
            ) : null}
            {status === "ready" ? (
                <>
                    <div className="pointer-events-none absolute bottom-2 left-2.5 rounded-full bg-background/75 px-2.5 py-0.5 text-[10px] text-muted-foreground backdrop-blur">
                        左键拖拽旋转 · 滚轮缩放
                    </div>
                    <div className="absolute right-2 top-2 flex items-center gap-1 rounded-full border bg-background/80 p-0.5 backdrop-blur">
                        <Button
                            type="button"
                            size="xs"
                            variant={autoRotate ? "secondary" : "ghost"}
                            className="h-6 rounded-full px-2 text-[11px]"
                            onClick={() => setAutoRotate((v) => !v)}
                        >
                            <RotateCw className="size-3" />
                            <span>旋转</span>
                        </Button>
                        <Button
                            type="button"
                            size="xs"
                            variant={wireframe ? "secondary" : "ghost"}
                            className="h-6 rounded-full px-2 text-[11px]"
                            onClick={() => setWireframe((v) => !v)}
                        >
                            <span>线框</span>
                        </Button>
                        <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            className="h-6 rounded-full px-2 text-[11px]"
                            aria-label="重置视角"
                            onClick={() => controlsRef.current?.reset()}
                        >
                            <RotateCcw className="size-3" />
                        </Button>
                    </div>
                </>
            ) : null}
        </div>
    );
}
