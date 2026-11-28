const extension = "app.tranquiliti.theme";
const colors = [
  "canvas",
  "surface",
  "elevated",
  "ink",
  "muted",
  "primary",
  "onPrimary",
  "focus",
  "edge",
  "success",
  "warning",
  "error",
  "glint",
];

function cssColor(value, path, opaque = true) {
  const { colorSpace, components, alpha, hex } = value ?? {};
  if (
    colorSpace !== "srgb" ||
    !Array.isArray(components) ||
    components.length !== 3 ||
    ![...components, alpha].every(
      (channel) => Number.isFinite(channel) && channel >= 0 && channel <= 1,
    ) ||
    (opaque && alpha !== 1)
  ) {
    throw new Error(`Expected an sRGB color for ${path}`);
  }
  const rgb = components.map((channel) => Math.round(channel * 255));
  const computedHex =
    "#" + rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("");
  if (computedHex !== hex?.toLowerCase())
    throw new Error(`Color channels do not match ${hex} for ${path}`);
  return alpha === 1 ? computedHex : `rgb(${rgb.join(" ")} / ${alpha})`;
}

function dimension(value, path) {
  if (value?.unit !== "px" || !Number.isFinite(value.value)) {
    throw new Error(`Expected a px dimension for ${path}`);
  }
  return `${value.value}px`;
}

function fontStack(token, path) {
  const { $type, $value } = token ?? {};
  if (
    $type !== "fontFamily" ||
    !Array.isArray($value) ||
    !$value.length ||
    !$value.every(
      (name) => typeof name === "string" && /^[a-zA-Z0-9 -]+$/.test(name),
    )
  ) {
    throw new Error(`Invalid font stack for ${path}`);
  }
  return $value
    .map((name) => (name.includes(" ") ? JSON.stringify(name) : name))
    .join(", ");
}

function paletteColor(base, overlay, mode, role, id) {
  const group = { ...base[mode], ...overlay[mode] };
  const token = group[role];
  const path = `${id}/${mode}/${role}`;
  if ((token?.$type ?? group.$type) !== "color")
    throw new Error(`Missing color token ${path}`);
  return cssColor(token?.$value, path);
}

/** Convert the Tranquiliti DTCG contract into one scoped CSS rule. */
export function compileTheme(base, overlay, id) {
  const authoring = base.$extensions?.[extension];
  const metadata = overlay.$extensions?.[extension];
  if (
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) ||
    metadata?.id !== id ||
    authoring?.contractVersion !== 1 ||
    metadata.contractVersion !== authoring.contractVersion
  ) {
    throw new Error(`Invalid theme identity or contract for ${id}`);
  }

  const type = { ...base.type, ...overlay.type };
  const fonts = ["body", "display", "code"].map(
    (role) =>
      `--theme-font-${role}: ${fontStack(type[role], `${id}/${role}`)};`,
  );
  const { radius, shadow } = { ...base.shape, ...overlay.shape };
  if (radius?.$type !== "dimension" || shadow?.$type !== "shadow") {
    throw new Error(`Invalid geometry tokens for ${id}`);
  }
  const shadowValue = shadow.$value;
  const offsets = ["offsetX", "offsetY", "blur", "spread"].map((role) =>
    dimension(shadowValue?.[role], `${id}/shadow/${role}`),
  );
  const style = [
    "color-scheme: light dark;",
    ...fonts,
    `--theme-radius: ${dimension(radius.$value, `${id}/radius`)};`,
    `--theme-shadow: ${offsets.join(" ")} ${cssColor(shadowValue.color, `${id}/shadow`, false)};`,
    ...colors.map((role) => {
      const light = paletteColor(base, overlay, "light", role, id);
      const dark = paletteColor(base, overlay, "dark", role, id);
      const cssRole = role === "onPrimary" ? "on-primary" : role;
      return `--color-${cssRole}: light-dark(${light}, ${dark});`;
    }),
  ];
  return `[data-theme="${id}"] {\n  ${style.join("\n  ")}\n}`;
}
