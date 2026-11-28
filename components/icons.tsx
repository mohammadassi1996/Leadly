const p = { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };

export const ListIcon = () => (<svg {...p}><path d="M4 6h16M4 12h16M4 18h10" /></svg>);
export const SearchIcon = () => (<svg {...p}><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>);
export const PipelineIcon = () => (<svg {...p}><rect x="3" y="4" width="5" height="16" rx="1" /><rect x="10" y="4" width="5" height="11" rx="1" /><rect x="17" y="4" width="4" height="7" rx="1" /></svg>);
export const PhoneIcon = () => (<svg {...p} width={16} height={16}><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" /></svg>);
export const ChatIcon = () => (<svg {...p} width={16} height={16}><path d="M21 12a9 9 0 0 1-13.5 7.8L3 21l1.2-4.5A9 9 0 1 1 21 12z" /></svg>);
