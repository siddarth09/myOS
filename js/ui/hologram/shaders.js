/** GLSL for the figure and the ring it stands on. Colors are premultiplied. */
export const BODY_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec3 a_position;
layout(location=1) in vec3 a_normal;
layout(location=2) in float a_muscle;
layout(location=3) in float a_edge;
uniform mat4 u_view;
uniform mat4 u_projection;
uniform float u_level[21];
uniform float u_selected;
out vec3 v_normal;
out vec3 v_eye;
out float v_height;
out float v_level;
out float v_edge;
out float v_muscle;
out float v_picked;
void main() {
  vec4 eye = u_view * vec4(a_position, 1.0);
  int id = int(a_muscle + 0.5);
  v_normal = mat3(u_view) * a_normal;
  v_eye = eye.xyz;
  v_height = a_position.y;
  v_level = u_level[id];
  v_edge = a_edge;
  v_muscle = id > 0 ? 1.0 : 0.0;
  v_picked = u_selected > 0.5 && abs(a_muscle - u_selected) < 0.5 ? 1.0 : 0.0;
  gl_Position = u_projection * eye;
}`;

export const BODY_FRAGMENT = `#version 300 es
precision highp float;
in vec3 v_normal;
in vec3 v_eye;
in float v_height;
in float v_level;
in float v_edge;
in float v_muscle;
in float v_picked;
uniform vec3 u_glow;
uniform vec3 u_shell;
uniform vec3 u_hot;
uniform float u_strength;
uniform float u_line;
out vec4 color;
void main() {
  vec3 n = normalize(v_normal);
  float facing = abs(dot(n, normalize(-v_eye)));
  float rim = pow(1.0 - facing, 2.2);
  float light = 0.5 + 0.5 * dot(n, normalize(vec3(-0.35, 0.65, 0.68)));
  float sheen = pow(max(dot(n, normalize(vec3(-0.2, 0.42, 0.9))), 0.0), 18.0);

  // The untrained body: glass, brightest where it turns away.
  float alpha = 0.10 + 0.18 * light * light + 0.75 * rim;
  vec3 tint = mix(u_shell, u_glow, 0.35 + 0.65 * rim) * (0.6 + 0.65 * light + 0.5 * rim);

  // Trained muscle fills in, darker towards its edges, so neighbours stay apart.
  float body = smoothstep(0.02, 0.5, v_edge) * v_muscle;
  float fill = body * pow(v_level, 0.75);
  vec3 flesh = mix(u_glow * (0.22 + 0.86 * light * light), u_hot, 0.55 * sheen + 0.22 * v_level * light * light);
  tint = mix(tint, flesh, min(1.0, fill * 1.15));
  alpha = mix(alpha, 0.97, fill);

  // Fine seams give the untrained muscles their shape.
  float seam = v_muscle * (1.0 - smoothstep(0.0, 0.32, v_edge));
  tint *= 1.0 - 0.55 * seam;
  alpha += 0.05 * seam;

  tint = mix(tint, u_glow * (0.55 + 0.6 * light) + u_hot * 0.7 * rim, v_picked * 0.6);
  alpha = max(alpha, v_picked * (0.55 + 0.4 * rim));

  // Scan lines, fixed to the body so they turn and scale with it.
  float scan = 0.5 + 0.5 * sin(v_height * u_line);
  tint *= 0.86 + 0.14 * scan;
  alpha *= u_strength;
  color = vec4(tint * alpha, alpha);
}`;

export const RING_VERTEX = `#version 300 es
layout(location=0) in vec4 a_point;
uniform mat4 u_view;
uniform mat4 u_projection;
out float v_alpha;
void main() {
  v_alpha = a_point.w;
  gl_Position = u_projection * u_view * vec4(a_point.xyz, 1.0);
}`;

export const RING_FRAGMENT = `#version 300 es
precision mediump float;
in float v_alpha;
uniform vec3 u_glow;
out vec4 color;
void main() { color = vec4(u_glow * v_alpha, v_alpha); }`;
