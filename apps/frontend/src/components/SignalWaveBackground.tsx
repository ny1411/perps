import { useEffect, useRef } from 'react';

const shader = `
precision highp float;

uniform vec2 u_resolution;
uniform float u_time;
uniform float u_intensity;
uniform float u_density;
uniform float u_waveSpeed;
uniform float u_particleSpeed;
uniform float u_waveHeight;
uniform float u_edgeGlow;
uniform float u_grain;
uniform float u_particles;
uniform float u_bloom;
uniform float u_wavePosition;
uniform float u_topOffset;
uniform float u_bottomOffset;
uniform float u_topWaveAmount;
uniform float u_bottomWaveAmount;
uniform float u_lowerDrift;
uniform float u_warmTopMin;
uniform float u_warmTopMax;
uniform float u_warmBottomMin;
uniform float u_warmBottomMax;
uniform float u_warmTopStrength;
uniform float u_warmBottomStrength;
uniform float u_particleStrength;
uniform float u_grainStrength;
uniform float u_downGlowTop;
uniform float u_downGlowBottom;
uniform float u_upGlowTop;
uniform float u_upGlowBottom;
uniform float u_lowerBlackStart;
uniform float u_lowerBlackEnd;
uniform vec3 u_particleColor;
uniform vec3 u_indigo;
uniform vec3 u_redBrown;
uniform vec3 u_purple;
uniform vec3 u_amber;
uniform vec3 u_horizonColor;
uniform vec3 u_deepLavender;
uniform vec3 u_paleLavender;
uniform vec3 u_waveColor;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);

  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution.xy;
  float waveTime = u_time * u_waveSpeed;
  float particleTime = u_time * u_particleSpeed;
  float x = uv.x;

  // The reference is a broad, dark, organic shape:
  // its upper edge rises near the middle while its lower edge dips.
  float broadShape = pow(max(sin(3.14159265 * x), 0.0), 1.15);

  float drift =
      sin(x * 6.28318 + waveTime * 0.22) * 0.010
    + sin(x * 12.566 + waveTime * 0.16) * 0.004
    + (noise(vec2(x * 2.8 + waveTime * 0.025, 1.7)) - 0.5) * 0.012;

  float top = u_wavePosition + u_topOffset
    + broadShape * u_topWaveAmount * u_waveHeight + drift;

  float lowerDrift =
      sin(x * 5.4 - waveTime * 0.17 + 0.8) * 0.010
    + sin(x * 13.2 + waveTime * 0.13) * 0.006
    + sin(x * 25.0 - waveTime * 0.095 + sin(x * 3.2)) * 0.0035
    + (noise(vec2(x * 3.6 - waveTime * 0.022, 4.8)) - 0.5) * 0.018;
  lowerDrift *= u_lowerDrift;

  float bottom = u_wavePosition - u_bottomOffset
    - broadShape * u_bottomWaveAmount * u_waveHeight
    + drift * 0.35
    + lowerDrift;

  float dTop = abs(uv.y - top);
  float dBottom = abs(uv.y - bottom);
  float inWave = step(bottom, uv.y) * step(uv.y, top);
  float aboveWave = step(top + 0.002, uv.y);

  // Layered lavender atmosphere with an irregular, brighter horizon.
  float aboveDistance = max(uv.y - top, 0.0);
  float horizonNoise = noise(vec2(x * 4.3 + waveTime * 0.018, 1.2));
  float upperFade = smoothstep(0.0, 0.57, aboveDistance);
  vec3 bg = mix(u_horizonColor, u_deepLavender, upperFade * 0.78);
  bg += vec3(0.12, 0.105, 0.14) * horizonNoise;

  // Uneven pools of pink, peach and cool lilac light behind the crest.
  float radialA = exp(-pow((x - 0.16) * 5.3, 2.0) - pow((aboveDistance - 0.13) * 4.8, 2.0));
  float radialB = exp(-pow((x - 0.43) * 3.1, 2.0) - pow((aboveDistance - 0.30) * 3.1, 2.0));
  float radialC = exp(-pow((x - 0.76) * 4.1, 2.0) - pow((aboveDistance - 0.11) * 5.5, 2.0));
  float radialD = exp(-pow((x - 0.98) * 3.6, 2.0) - pow((aboveDistance - 0.20) * 3.8, 2.0));
  float whiteHaze = exp(-pow((x - 0.53) * 2.4, 2.0) - pow((aboveDistance - 0.37) * 2.4, 2.0));
  float upperLeftLight = exp(-pow((x - 0.055) * 5.0, 2.0) - pow((uv.y - 0.91) * 3.1, 2.0));
  float upperRightLight = exp(-pow((x - 0.955) * 5.0, 2.0) - pow((uv.y - 0.91) * 3.1, 2.0));
  bg += u_paleLavender * whiteHaze * 0.43;
  bg += vec3(0.34, 0.32, 0.39) * (upperLeftLight + upperRightLight) * u_intensity;
  bg += vec3(0.40, 0.16, 0.25) * radialA * 0.82;
  bg += vec3(0.27, 0.19, 0.40) * radialB * 0.69;
  bg += vec3(0.47, 0.16, 0.26) * radialC * 0.88;
  bg += vec3(0.44, 0.18, 0.10) * radialD * 0.78;

  // A soft defocused field of color bleeds from behind the wave edges.
  // Its spread varies along the contours and drifts slowly over time.
  float topSpread = mix(5.2, 16.5, noise(vec2(x * 2.8 - waveTime * 0.035, 2.0)));
  float bottomSpread = mix(4.8, 14.0, noise(vec2(x * 3.5 + waveTime * 0.028, 8.0)));
  float backBlurTop = exp(-dTop * topSpread / max(u_edgeGlow, 0.25));
  float backBlurBottom = exp(-dBottom * bottomSpread / max(u_edgeGlow, 0.25));
  float backVaryTop = noise(vec2(x * 5.2 + waveTime * 0.024, 3.0));
  float backVaryBottom = noise(vec2(x * 4.1 - waveTime * 0.018, 7.0));
  vec3 backTopColor = mix(u_indigo, u_purple, backVaryTop);
  vec3 backBottomColor = mix(u_redBrown, u_purple, backVaryBottom);
  // UV y grows upward, so downward-only spill is limited to y below each edge.
  float topDown = 1.0 - smoothstep(top - 0.008, top + 0.008, uv.y);
  float bottomDown = 1.0 - smoothstep(bottom - 0.008, bottom + 0.008, uv.y);
  float topUp = smoothstep(top - 0.008, top + 0.008, uv.y);
  float bottomUp = smoothstep(bottom - 0.008, bottom + 0.008, uv.y);
  float topUpSpread = mix(8.0, 17.0, noise(vec2(x * 2.4 + waveTime * 0.027, 5.0)));
  float bottomUpSpread = mix(10.0, 20.0, noise(vec2(x * 3.1 - waveTime * 0.022, 6.0)));
  float upBlurTop = exp(-dTop * topUpSpread / max(u_edgeGlow, 0.25));
  float upBlurBottom = exp(-dBottom * bottomUpSpread / max(u_edgeGlow, 0.25));
  bg += backTopColor * backBlurTop * topDown * 0.82 * u_intensity * u_bloom;
  bg += backBottomColor * backBlurBottom * bottomDown * 0.56 * u_intensity * u_bloom;
  // A faint, narrower upward lift keeps the two sides intentionally asymmetric.
  bg += u_purple * upBlurTop * topUp * 0.24 * u_intensity * u_bloom;
  bg += u_purple * upBlurBottom * bottomUp * 0.13 * u_intensity * u_bloom;

  // Dense rows of real zero and eight glyphs, drawn as soft rounded outlines.
  float cellsX = 148.0 * u_density;
  float cellsY = cellsX * 0.59;
  vec2 grid = uv * vec2(cellsX, cellsY);
  vec2 cell = floor(grid);
  vec2 local = fract(grid);
  float rnd = hash(cell + 8.3);
  float glyphType = step(0.52, hash(cell + 21.7));
  vec2 q = (local - 0.5) / vec2(0.64, 0.82);
  float oval = length(q);
  float glyphOuter = 1.0 - smoothstep(0.73, 0.88, abs(oval - 0.73));
  float divider = 1.0 - smoothstep(0.045, 0.12, abs(local.y - 0.5));
  float figureEight = glyphOuter * (1.0 - (1.0 - glyphType) * divider);
  float glyph = figureEight * step(0.54, rnd);
  float flicker = 0.70 + 0.30 * sin(particleTime * (1.05 + rnd * 1.4) + rnd * 31.0);
  float fieldMask = aboveWave *
    smoothstep(0.0, 0.025, aboveDistance);
  float particleMask = glyph * fieldMask *
    u_particles * u_intensity * flicker;
  vec3 glyphColor = u_particleColor;
  bg += glyphColor * particleMask * u_particleStrength;

  // Dark, almost-black fluid mass.
  bg = mix(bg, u_waveColor, inWave);

  // Fade into shadow gradually beneath the lower edge, retaining its colored glow.
  float lowerFade = smoothstep(bottom - 0.31, bottom - 0.015, uv.y);
  float lowerAmbient = exp(-pow((uv.y - (bottom - 0.075)) * 5.0, 2.0));
  vec3 lowerBase = vec3(0.010, 0.006, 0.014) + backBottomColor * lowerAmbient * 0.045;
  bg = mix(bg, lowerBase, lowerFade * 0.92);

  // Pink contour with a broad soft halo and a narrow bright core.
  float edgeSoftness = max(u_edgeGlow, 0.25);
  float topCore = exp(-dTop * (125.0 / edgeSoftness));
  float bottomCore = exp(-dBottom * (125.0 / edgeSoftness));
  float topHaloWidth = mix(10.0, 25.0, noise(vec2(x * 3.0 - waveTime * 0.035, 4.0)));
  float bottomHaloWidth = mix(9.0, 23.0, noise(vec2(x * 3.6 + waveTime * 0.03, 9.0)));
  float topHalo = exp(-dTop * (topHaloWidth / edgeSoftness));
  float bottomHalo = exp(-dBottom * (bottomHaloWidth / edgeSoftness));
  float topUpHalo = exp(-dTop * (topHaloWidth * 1.35 / edgeSoftness));
  float bottomUpHalo = exp(-dBottom * (bottomHaloWidth * 1.25 / edgeSoftness));

  float edgeVariation = noise(vec2(x * 8.0, 3.0 + waveTime * 0.025));
  vec3 topEdgeColor = mix(u_indigo, u_purple, smoothstep(0.55, 0.92, edgeVariation));
  vec3 bottomEdgeColor = mix(u_redBrown, u_purple, smoothstep(0.42, 0.82, edgeVariation));

  bg += topEdgeColor * topHalo * topDown * u_downGlowTop * u_intensity * u_bloom;
  bg += bottomEdgeColor * bottomHalo * bottomDown * u_downGlowBottom * u_intensity * u_bloom;
  bg += u_purple * topUpHalo * topUp * u_upGlowTop * u_intensity * u_bloom;
  bg += u_purple * bottomUpHalo * bottomUp * u_upGlowBottom * u_intensity * u_bloom;
  bg += topEdgeColor * topCore * topDown * u_downGlowTop * 1.14 * u_intensity * u_bloom;
  bg += bottomEdgeColor * bottomCore * bottomDown * u_downGlowBottom * 1.38 * u_intensity * u_bloom;

  // Warm accent bands breathe to different heights as they travel along the wave.
  float warmHeightTop = mix(u_warmTopMin, u_warmTopMax,
    noise(vec2(x * 2.1 - waveTime * 0.045, 11.0)));
  float warmHeightBottom = mix(u_warmBottomMin, u_warmBottomMax,
    noise(vec2(x * 2.7 + waveTime * 0.038, 14.0)));
  float warmPatchTop = smoothstep(0.48, 0.78,
    noise(vec2(x * 4.2 - waveTime * 0.052, 2.7)));
  float warmPatchBottom = smoothstep(0.58, 0.84,
    noise(vec2(x * 3.6 + waveTime * 0.047, 5.4)));
  float warmGradientTop = exp(-dTop / warmHeightTop) * topDown;
  float warmGradientBottom = exp(-dBottom / warmHeightBottom) * bottomDown;
  bg += u_amber * warmGradientTop * warmPatchTop * u_warmTopStrength * u_intensity * u_bloom;
  bg += u_amber * warmGradientBottom * warmPatchBottom * u_warmBottomStrength * u_intensity * u_bloom;

  // A little warm light spills into the upper edge of the dark mass.
  float innerTop = exp(-dTop * 34.0) * inWave;
  bg += vec3(0.22, 0.025, 0.075) * innerTop * 0.22 * u_bloom;

  // Fine moving grain; keep it subtle so the pixels remain readable.
  float grain = hash(gl_FragCoord.xy +
    mod(floor(u_time * 24.0), 97.0)) - 0.5;
  bg += grain * u_grainStrength * u_grain * (1.0 - smoothstep(0.43, 0.58, uv.y));

  // Keep a narrow lower-edge halo, then return the rest of the bottom to black.
  float lowerBlack = 1.0 - smoothstep(bottom - u_lowerBlackStart, bottom - u_lowerBlackEnd, uv.y);
  bg = mix(bg, vec3(0.0), lowerBlack);

  // Gentle tone compression.
  bg = max(bg, vec3(0.0));
  bg = bg / (1.0 + bg * 0.22);

  gl_FragColor = vec4(bg, 1.0);
}`;

// Edit this single object to customize the background effect.
const SIGNAL_WAVE_CONFIG = {
  // RGB values mirror the landing page CSS palette tokens.
  palette950: [0, 0.071, 0.098], palette800: [0, 0.373, 0.451],
  palette700: [0.039, 0.576, 0.588], palette300: [0.58, 0.824, 0.741],
  palette200: [0.914, 0.847, 0.651], palette500: [0.933, 0.608, 0.0],
  palette600: [0.792, 0.404, 0.008], paletteWarm700: [0.733, 0.243, 0.012],
  paletteWarm800: [0.682, 0.125, 0.071], paletteWarm900: [0.608, 0.133, 0.149],
  intensity: 1, density: 1, speed: 10, particleSpeed: 1, waveHeight: 2.5,
  edgeGlow: 1, grain: 8, particles: 1, bloom: 1, wavePosition: .35,
  topOffset: 0.055, bottomOffset: 0.075, topWaveAmount: 0.085, bottomWaveAmount: 0.075,
  lowerDrift: 1, warmTopMin: 0.012, warmTopMax: 0.072,
  warmBottomMin: 0.010, warmBottomMax: 0.058,
  warmTopStrength: 0.42, warmBottomStrength: 0.30,
  particleStrength: 0.78, grainStrength: 0.018,
  downGlowTop: 0.58, downGlowBottom: 0.39, upGlowTop: 0.26, upGlowBottom: 0.15,
  lowerBlackStart: 0.105, lowerBlackEnd: 0.025,
  particleColor: [0.58, 0.824, 0.741],
  indigo: [0, 0.373, 0.451], redBrown: [0.608, 0.133, 0.149],
  purple: [0.039, 0.576, 0.588], amber: [0.933, 0.608, 0.0],
  horizonColor: [0.58, 0.824, 0.741], deepLavender: [0, 0.071, 0.098],
  paleLavender: [0.914, 0.847, 0.651], waveColor: [0, 0.071, 0.098],
};

export const SignalWaveBackground = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'high-performance' });
    if (!gl) return;

    const compile = (type: number, source: string) => {
      const result = gl.createShader(type);
      if (!result) return null;
      gl.shaderSource(result, source);
      gl.compileShader(result);
      if (!gl.getShaderParameter(result, gl.COMPILE_STATUS)) {
        console.error('Signal wave shader error:', gl.getShaderInfoLog(result));
        gl.deleteShader(result);
        return null;
      }
      return result;
    };
    const vertex = compile(gl.VERTEX_SHADER, 'attribute vec2 position; void main(){ gl_Position=vec4(position,0.0,1.0); }');
    const fragment = compile(gl.FRAGMENT_SHADER, shader);
    if (!vertex || !fragment) return;
    const program = gl.createProgram();
    if (!program) return;
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'position');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const resolution = gl.getUniformLocation(program, 'u_resolution');
    const time = gl.getUniformLocation(program, 'u_time');
    const uniforms = {
      intensity: gl.getUniformLocation(program, 'u_intensity'), density: gl.getUniformLocation(program, 'u_density'),
      speed: gl.getUniformLocation(program, 'u_waveSpeed'), particleSpeed: gl.getUniformLocation(program, 'u_particleSpeed'),
      waveHeight: gl.getUniformLocation(program, 'u_waveHeight'),
      edgeGlow: gl.getUniformLocation(program, 'u_edgeGlow'), grain: gl.getUniformLocation(program, 'u_grain'),
      particles: gl.getUniformLocation(program, 'u_particles'), bloom: gl.getUniformLocation(program, 'u_bloom'),
      wavePosition: gl.getUniformLocation(program, 'u_wavePosition'),
      topOffset: gl.getUniformLocation(program, 'u_topOffset'),
      bottomOffset: gl.getUniformLocation(program, 'u_bottomOffset'),
      topWaveAmount: gl.getUniformLocation(program, 'u_topWaveAmount'),
      bottomWaveAmount: gl.getUniformLocation(program, 'u_bottomWaveAmount'),
      lowerDrift: gl.getUniformLocation(program, 'u_lowerDrift'),
      warmTopMin: gl.getUniformLocation(program, 'u_warmTopMin'),
      warmTopMax: gl.getUniformLocation(program, 'u_warmTopMax'),
      warmBottomMin: gl.getUniformLocation(program, 'u_warmBottomMin'),
      warmBottomMax: gl.getUniformLocation(program, 'u_warmBottomMax'),
      warmTopStrength: gl.getUniformLocation(program, 'u_warmTopStrength'),
      warmBottomStrength: gl.getUniformLocation(program, 'u_warmBottomStrength'),
      particleStrength: gl.getUniformLocation(program, 'u_particleStrength'),
      grainStrength: gl.getUniformLocation(program, 'u_grainStrength'),
      downGlowTop: gl.getUniformLocation(program, 'u_downGlowTop'),
      downGlowBottom: gl.getUniformLocation(program, 'u_downGlowBottom'),
      upGlowTop: gl.getUniformLocation(program, 'u_upGlowTop'),
      upGlowBottom: gl.getUniformLocation(program, 'u_upGlowBottom'),
      lowerBlackStart: gl.getUniformLocation(program, 'u_lowerBlackStart'),
      lowerBlackEnd: gl.getUniformLocation(program, 'u_lowerBlackEnd'),
    };
    const colorUniforms = {
      particleColor: gl.getUniformLocation(program, 'u_particleColor'),
      indigo: gl.getUniformLocation(program, 'u_indigo'),
      redBrown: gl.getUniformLocation(program, 'u_redBrown'),
      purple: gl.getUniformLocation(program, 'u_purple'),
      amber: gl.getUniformLocation(program, 'u_amber'),
      horizonColor: gl.getUniformLocation(program, 'u_horizonColor'),
      deepLavender: gl.getUniformLocation(program, 'u_deepLavender'),
      paleLavender: gl.getUniformLocation(program, 'u_paleLavender'),
      waveColor: gl.getUniformLocation(program, 'u_waveColor'),
    };
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const start = performance.now();
    let frame = 0;
    let raf = 0;
    const draw = (now: number) => {
      const ratio = Math.min(window.devicePixelRatio || 1, 1.6);
      const width = Math.max(1, Math.floor(canvas.clientWidth * ratio));
      const height = Math.max(1, Math.floor(canvas.clientHeight * ratio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width; canvas.height = height; gl.viewport(0, 0, width, height);
      }
      gl.uniform2f(resolution, width, height);
      gl.uniform1f(time, reducedMotion ? 0 : (now - start) / 1000);
      Object.entries(uniforms).forEach(([key, location]) => {
        const value = SIGNAL_WAVE_CONFIG[key as keyof typeof SIGNAL_WAVE_CONFIG];
        if (typeof value === 'number') gl.uniform1f(location, value);
      });
      Object.entries(colorUniforms).forEach(([key, location]) => {
        const color = SIGNAL_WAVE_CONFIG[key as keyof typeof SIGNAL_WAVE_CONFIG];
        if (Array.isArray(color)) gl.uniform3fv(location, color);
      });
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      if (!reducedMotion || frame++ === 0) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
    };
  }, []);

  return <canvas ref={canvasRef} className="signal-wave-canvas" aria-hidden="true" />;
};
