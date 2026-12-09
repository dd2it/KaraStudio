import React, { useEffect, useRef } from 'react';
import { GlassRenderer } from '../../liquid-glass-webgpu-main/src/GlassRenderer';
import { capturePage, capturePixelRatio } from '../../liquid-glass-webgpu-main/src/capturePage';
import { GLASS_SHAPE } from '../../liquid-glass-webgpu-main/src/glassUniforms';

interface GlassEffectProps {
  width?: number;
  height?: number;
}

const GlassEffect: React.FC<GlassEffectProps> = ({ width = 360, height }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const glassHeight = height || width * (GLASS_SHAPE.height / GLASS_SHAPE.width);

  useEffect(() => {
    const initGlassEffect = async () => {
      if (!canvasRef.current || !containerRef.current) return;

      const device = await (async () => {
        const adapter = await navigator.gpu?.requestAdapter();
        return adapter ? adapter.requestDevice() : null;
      })();

      if (!device) {
        console.error('WebGPU non supporté');
        return;
      }

      const renderer = new GlassRenderer(device, canvasRef.current);
      let pixelRatio = 1;

      const recapture = async () => {
        pixelRatio = capturePixelRatio(containerRef.current!, device);
        canvasRef.current!.style.width = `${width}px`;
        canvasRef.current!.style.height = `${glassHeight}px`;
        canvasRef.current!.width = Math.round(width * pixelRatio);
        canvasRef.current!.height = Math.round(glassHeight * pixelRatio);

        renderer.showPage(await capturePage(containerRef.current!, pixelRatio, device));
        canvasRef.current!.hidden = false;
      };

      const drawFrame = () => {
        const canvasBox = canvasRef.current!.getBoundingClientRect();
        const containerBox = containerRef.current!.getBoundingClientRect();
        renderer.render({
          x: (canvasBox.left - containerBox.left) * pixelRatio,
          y: (canvasBox.top - containerBox.top) * pixelRatio,
          width: canvasRef.current!.width,
          height: canvasRef.current!.height,
        });
        requestAnimationFrame(drawFrame);
      };

      await recapture();
      requestAnimationFrame(drawFrame);

      const resizeObserver = new ResizeObserver(() => recapture());
      resizeObserver.observe(containerRef.current!);

      return () => {
        resizeObserver.disconnect();
      };
    };

    initGlassEffect();
  }, [width, glassHeight]);

  return (
    <div
      ref={containerRef}
      style={{ 
        position: 'relative', 
        width: `${width}px`, 
        height: `${glassHeight}px`,
        overflow: 'hidden',
      }}
    >
      <canvas
        ref={canvasRef}
        style={
          {
            position: 'absolute',
            top: 0,
            left: 0,
            clipPath: `inset(0 round ${(GLASS_SHAPE.radius / 2) * (width / glassHeight)}px)`,
            pointerEvents: 'none',
          }
        }
      />
    </div>
  );
};

export default GlassEffect;