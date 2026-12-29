/**
 * Port of 7aseb-rs/src/components/icon.rs
 *
 * Reusable offline SVG icon component (Lucide 24x24 outline set). Icons are
 * loaded at build time from `assets/icons/*.svg` via Vite `?raw` and styled
 * with `stroke={color}` (`currentColor` by default).
 */
const modules = import.meta.glob('../../../assets/icons/*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const ICONS: Record<string, string> = {};
for (const [filePath, content] of Object.entries(modules)) {
  const fileName = filePath.split('/').pop() ?? '';
  const iconName = fileName.replace(/\.svg$/, '');
  ICONS[iconName] = content;
}

const ALIASES: Record<string, string> = {
  'circle-alert': 'alert-circle',
  'triangle-alert': 'alert-triangle',
  'chart-bar': 'bar-chart-3',
  'circle-check': 'check-circle',
  key: 'key-round',
  edit: 'pencil',
  undo: 'rotate-ccw',
  trash: 'trash-2',
  close: 'x',
};

function rawSvg(name: string): string {
  const resolved = ALIASES[name] ?? name;
  return ICONS[resolved] ?? ICONS.inbox ?? '';
}

function innerSvg(name: string): string {
  const svg = rawSvg(name);
  const openEnd = svg.indexOf('>');
  const afterOpen = openEnd >= 0 ? svg.slice(openEnd + 1) : svg;
  const closeIndex = afterOpen.lastIndexOf('</svg>');
  const beforeClose = closeIndex >= 0 ? afterOpen.slice(0, closeIndex) : afterOpen;
  return beforeClose.trim();
}

export interface IconProps {
  name: string;
  size?: number;
  color?: string;
  className?: string;
}

export function Icon({ name, size = 18, color = 'currentColor', className }: IconProps) {
  const classAttr = className ? `icon ${className}` : 'icon';
  return (
    <svg
      className={classAttr}
      data-icon={name}
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{ __html: innerSvg(name) }}
    />
  );
}
