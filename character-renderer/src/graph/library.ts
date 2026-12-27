/**
 * GLSL versions of Blender's shader nodes, matching how EEVEE evaluates them.
 *
 * Directions are kept in Blender's axes (Z up) so node graphs see the vectors
 * they were authored against. The vertex shader does the conversion.
 *
 * A closure (a "Shader" socket) is a vec4: light leaving the surface, then opacity.
 */
export const library = /* glsl */ `
const float PI_ = 3.141592653589793;

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float average(vec3 v) { return (v.x + v.y + v.z) / 3.0; }

float safeDivide(float a, float b) { return b != 0.0 ? a / b : 0.0; }
vec3 safeDivide(vec3 a, vec3 b) {
  return vec3(safeDivide(a.x, b.x), safeDivide(a.y, b.y), safeDivide(a.z, b.z));
}
float safePow(float a, float b) {
  if (a >= 0.0) return b == 0.0 ? 1.0 : pow(a, b);
  float whole = floor(b + 0.5);
  if (abs(b - whole) > 1e-6) return 0.0;
  float p = pow(-a, whole);
  return mod(whole, 2.0) == 0.0 ? p : -p;
}
float safeMod(float a, float b) { return b != 0.0 ? a - b * trunc(a / b) : 0.0; }
float pingPong(float a, float b) {
  return b != 0.0 ? abs(fract((a - b) / (b * 2.0)) * b * 2.0 - b) : 0.0;
}
float wrapValue(float a, float hi, float lo) {
  float range = hi - lo;
  return range != 0.0 ? a - range * floor((a - lo) / range) : lo;
}
vec3 safeNormalize(vec3 v) { float l = length(v); return l > 0.0 ? v / l : vec3(0.0); }

mat3 eulerMatrix(vec3 r) {
  vec3 c = cos(r), s = sin(r);
  return mat3(
    c.y * c.z, c.y * s.z, -s.y,
    s.x * s.y * c.z - c.x * s.z, s.x * s.y * s.z + c.x * c.z, s.x * c.y,
    c.x * s.y * c.z + s.x * s.z, c.x * s.y * s.z - s.x * c.z, c.x * c.y
  );
}

vec3 rgbToHsv(vec3 c) {
  float hi = max(c.r, max(c.g, c.b)), lo = min(c.r, min(c.g, c.b)), d = hi - lo;
  if (hi == 0.0 || d == 0.0) return vec3(0.0, 0.0, hi);
  vec3 k = (vec3(hi) - c) / d;
  float h = c.r == hi ? k.b - k.g : c.g == hi ? 2.0 + k.r - k.b : 4.0 + k.g - k.r;
  return vec3(fract(h / 6.0), d / hi, hi);
}
vec3 hsvToRgb(vec3 c) {
  vec3 rgb = clamp(abs(mod(c.x * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  return c.z * mix(vec3(1.0), rgb, c.y);
}
vec3 hueSaturation(float hue, float saturation, float value, float factor, vec3 color) {
  vec3 hsv = rgbToHsv(color);
  hsv.x = fract(hsv.x + hue + 0.5);
  hsv.y = clamp(hsv.y * saturation, 0.0, 1.0);
  hsv.z *= value;
  return max(mix(color, hsvToRgb(hsv), factor), 0.0);
}

float overlay1(float t, float a, float b) {
  return a < 0.5 ? a * (1.0 - t + 2.0 * t * b)
                 : 1.0 - (1.0 - t + 2.0 * t * (1.0 - b)) * (1.0 - a);
}
vec3 mixOverlay(float t, vec3 a, vec3 b) {
  return vec3(overlay1(t, a.r, b.r), overlay1(t, a.g, b.g), overlay1(t, a.b, b.b));
}
vec3 mixSoftLight(float t, vec3 a, vec3 b) {
  vec3 screen = 1.0 - (1.0 - b) * (1.0 - a);
  return (1.0 - t) * a + t * ((1.0 - a) * b * a + a * screen);
}
vec3 mixHsv(float t, vec3 a, vec3 b, bvec3 take) {
  vec3 x = rgbToHsv(a), y = rgbToHsv(b);
  if ((take.x) && y.y == 0.0) return a;
  return mix(a, hsvToRgb(vec3(take.x ? y.x : x.x, take.y ? y.y : x.y, take.z ? y.z : x.z)), t);
}

float fresnelDielectric(vec3 view, vec3 n, float eta) {
  float c = abs(dot(view, n));
  float g = eta * eta - 1.0 + c * c;
  if (g <= 0.0) return 1.0;
  g = sqrt(g);
  float a = (g - c) / (g + c);
  float b = (c * (g + c) - 1.0) / (c * (g - c) + 1.0);
  return 0.5 * a * a * (1.0 + b * b);
}

vec3 diffuseLight(vec3 n) {
  vec3 light = ambientColor;
  for (int i = 0; i < NUM_LIGHTS; i++)
    light += lightColor[i] * max(dot(n, lightDirection[i]), 0.0) / PI_;
  return light;
}

// EEVEE fits highlights with linearly transformed cosines (Heitz et al. 2016). Toon
// ramps turn small differences in a highlight into visible edges, so do the same.
vec3 specularLight(vec3 n, vec3 view, vec3 f0, float roughness) {
  float r = clamp(roughness, 0.03, 1.0);
  float nv = clamp(dot(n, view), 1e-4, 1.0);

  vec2 at = vec2(r, sqrt(1.0 - nv)) * (63.0 / 64.0) + 0.5 / 64.0;
  vec4 m = texture2D(ltcTable, at);
  vec4 total = texture2D(ltcTotals, at);
  vec3 reflectance = f0 * total.x + (1.0 - f0) * total.y * clamp(50.0 * f0.g, 0.0, 1.0);
  mat3 inverseLobe = mat3(vec3(m.x, 0.0, m.y), vec3(0.0, 1.0, 0.0), vec3(m.z, 0.0, m.w));
  float area = abs(m.x * m.w - m.y * m.z);
  vec3 side = safeNormalize(view - n * dot(n, view));
  mat3 frame = mat3(side, cross(n, side), n);

  // The surroundings are one flat color, so their reflection is too. A light just
  // behind the horizon still counts, as it does in EEVEE.
  vec3 light = ambientColor;
  for (int i = 0; i < NUM_LIGHTS; i++) {
    vec3 l = lightDirection[i] * frame;
    vec3 p = inverseLobe * l;
    float d = length(p);
    light += lightColor[i] * max(p.z / d, 0.0) / PI_ * area / (d * d * d);
  }
  return light * reflectance;
}

vec3 principled(vec3 base, float metallic, float roughness, float ior, vec3 n, vec3 view) {
  float f = (ior - 1.0) / (ior + 1.0);
  vec3 f0 = mix(vec3(f * f), base, metallic);
  return base * (1.0 - metallic) * diffuseLight(n) + specularLight(n, view, f0, roughness);
}
`;
