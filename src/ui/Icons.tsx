// 简约线性图标（内联 SVG，无依赖）

interface IconProps {
  size?: number;
  className?: string;
}

const base = (size = 18) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
});

export const IconUsers = ({ size, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M16 19v-1.5a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4V19" />
    <circle cx="9" cy="7" r="3.2" />
    <path d="M22 19v-1.5a4 4 0 0 0-3-3.8" />
    <path d="M16 4.2a3.2 3.2 0 0 1 0 5.6" />
  </svg>
);

export const IconBody = ({ size, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <circle cx="12" cy="4.5" r="2.2" />
    <path d="M12 7v7" />
    <path d="M8 9.5 12 8l4 1.5" />
    <path d="M12 14 9.5 21" />
    <path d="M12 14l2.5 7" />
  </svg>
);

export const IconArt = ({ size, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <rect x="3" y="3" width="18" height="18" rx="2.5" />
    <circle cx="8.5" cy="8.5" r="1.6" />
    <path d="M21 15.5 16 11 5 21" />
  </svg>
);

export const IconFit = ({ size, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M4 12a8 8 0 0 1 16 0" />
    <path d="M4 12a8 8 0 0 0 16 0" />
    <path d="M12 4v16" strokeDasharray="2 2" />
  </svg>
);

export const IconPlan = ({ size, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <rect x="3.5" y="4" width="17" height="17" rx="2" />
    <path d="M3.5 9h17M8 2.5v3M16 2.5v3" />
    <path d="M7.5 13h4M7.5 16.5h7" />
  </svg>
);

export const IconStencil = ({ size, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M6 3h9l4 4v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
    <path d="M14.5 3v4.5H19" />
    <path d="M8 13h8M8 17h5" />
  </svg>
);

export const IconPlus = ({ size, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export const IconTrash = ({ size, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13h10l1-13" />
  </svg>
);

export const IconUpload = ({ size, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M12 16V4M7 9l5-5 5 5" />
    <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
  </svg>
);

export const IconDownload = ({ size, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M12 4v12M7 11l5 5 5-5" />
    <path d="M4 19h16" />
  </svg>
);

export const IconRefresh = ({ size, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M20 11a8 8 0 1 0-.7 4" />
    <path d="M20 5v6h-6" />
  </svg>
);

export const IconCheck = ({ size, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M5 12.5 10 17 19 6.5" />
  </svg>
);

export const IconEye = ({ size, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
    <circle cx="12" cy="12" r="2.6" />
  </svg>
);

export const IconLayers = ({ size, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M12 3 3 8l9 5 9-5-9-5z" />
    <path d="M3 13l9 5 9-5" />
  </svg>
);

export const IconPrinter = ({ size, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M7 9V3h10v6" />
    <rect x="4" y="9" width="16" height="8" rx="1.5" />
    <path d="M7 17v4h10v-4" />
  </svg>
);

export const IconSpark = ({ size, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" />
  </svg>
);
