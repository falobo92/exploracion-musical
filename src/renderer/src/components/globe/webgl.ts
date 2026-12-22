/** Lo poco de WebGL2 que necesita el globo: programas con sus uniformes y texturas. */

export type Uniforms = Record<string, number | ArrayLike<number>>;

export interface Program {
  id: WebGLProgram;
  use(): void;
  /** Pone los uniformes que el programa tenga; los demás se ignoran. */
  set(values: Uniforms): void;
}

export function program(gl: WebGL2RenderingContext, vertex: string, fragment: string): Program {
  const linked = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, `#version 300 es\nprecision highp float;\n${source}`);
    gl.compileShader(shader);
    gl.attachShader(linked, shader);
  }
  gl.linkProgram(linked);
  if (!gl.getProgramParameter(linked, gl.LINK_STATUS)) {
    throw new Error(gl.getAttachedShaders(linked)!.map((s) => gl.getShaderInfoLog(s)).join('\n') || gl.getProgramInfoLog(linked) || 'sombreador');
  }

  const setters = new Map<string, (value: number | ArrayLike<number>) => void>();
  for (let i = 0; i < gl.getProgramParameter(linked, gl.ACTIVE_UNIFORMS); i++) {
    const { name, type } = gl.getActiveUniform(linked, i)!;
    const at = gl.getUniformLocation(linked, name)!;
    // A una textura se le pasa el número de su unidad.
    if (type === gl.SAMPLER_2D) setters.set(name, (v) => gl.uniform1i(at, v as number));
    else if (type === gl.FLOAT) setters.set(name, (v) => gl.uniform1f(at, v as number));
    else if (type === gl.FLOAT_VEC2) setters.set(name, (v) => gl.uniform2fv(at, v as number[]));
    else if (type === gl.FLOAT_VEC3) setters.set(name, (v) => gl.uniform3fv(at, v as number[]));
    else setters.set(name, (v) => gl.uniform4fv(at, v as number[]));
  }
  return {
    id: linked,
    use: () => gl.useProgram(linked),
    set(values) {
      for (const name in values) setters.get(name)?.(values[name]);
    },
  };
}

export interface TextureOptions {
  /** Un solo canal (R8) en vez de cuatro. */
  single?: boolean;
  /** Se lee interpolada, con mipmaps y anisotropía. */
  smooth?: boolean;
}

/** Crea la textura y la deja atada a su unidad. */
export function texture(gl: WebGL2RenderingContext, unit: number, width: number, height: number, data: Uint8Array | ImageBitmap, { single, smooth }: TextureOptions = {}): WebGLTexture {
  const made = gl.createTexture()!;
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, made);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const [kept, given] = single ? [gl.R8, gl.RED] : [gl.RGBA8, gl.RGBA];
  if (data instanceof Uint8Array) gl.texImage2D(gl.TEXTURE_2D, 0, kept, width, height, 0, given, gl.UNSIGNED_BYTE, data);
  else gl.texImage2D(gl.TEXTURE_2D, 0, kept, width, height, 0, given, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, smooth ? gl.LINEAR : gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, smooth ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST);
  if (smooth) {
    gl.generateMipmap(gl.TEXTURE_2D);
    const anisotropic = gl.getExtension('EXT_texture_filter_anisotropic');
    if (anisotropic) gl.texParameterf(gl.TEXTURE_2D, anisotropic.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  }
  return made;
}

/** Una textura del tamaño del lienzo en la que se dibuja; con `samples`, con bordes suavizados y plantilla. */
export function target(gl: WebGL2RenderingContext, unit: number, samples: number) {
  const made = gl.createTexture()!;
  const kept = gl.createFramebuffer()!;
  const drawn = samples ? gl.createFramebuffer()! : kept;
  const [color, stencil] = [gl.createRenderbuffer()!, gl.createRenderbuffer()!];
  let [width, height] = [0, 0];
  return {
    /** Deja la textura lista para dibujar en ella, limpia. */
    open(w: number, h: number) {
      if (w !== width || h !== height) {
        [width, height] = [w, h];
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, made);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, kept);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, made, 0);
        if (samples) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, drawn);
          for (const [buffer, format, at] of [[color, gl.RGBA8, gl.COLOR_ATTACHMENT0], [stencil, gl.DEPTH24_STENCIL8, gl.DEPTH_STENCIL_ATTACHMENT]] as const) {
            gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
            gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, w, h);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, buffer);
          }
        }
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, drawn);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    },
    /** Termina: lo dibujado en esa esquina pasa a la textura y se vuelve al lienzo. */
    close(w: number, h: number) {
      if (samples) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, drawn);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, kept);
        gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, drawn);
        gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_STENCIL_ATTACHMENT]);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    },
  };
}
