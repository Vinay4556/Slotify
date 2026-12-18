import { SVGProps } from 'react';

const paths: Record<string, string> = {
  home: 'M3 10.5 12 3l9 7.5M5.5 9v11h13V9M9 20v-6h6v6',
  dashboard: 'M3 13h8V3H3v10Zm10 8h8V11h-8v10ZM13 3v4h8V3h-8ZM3 21h8v-4H3v4Z',
  academic: 'M3 8.5 12 4l9 4.5-9 4.5-9-4.5ZM6 10v5c3.5 3 8.5 3 12 0v-5M21 9v6',
  faculty: 'M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2M9.5 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM17 3.2a4 4 0 0 1 0 7.6M21 21v-2a4 4 0 0 0-3-3.87',
  rooms: 'M4 21V4h16v17M8 8h2m4 0h2M8 12h2m4 0h2M8 16h2m4 0h2M10 21v-3h4v3',
  curriculum: 'M4 4.5A2.5 2.5 0 0 1 6.5 2H20v18H6.5A2.5 2.5 0 0 1 4 17.5v-13ZM4 16h16M8 6h8M8 10h6',
  import: 'M12 15V3m0 0L8 7m4-4 4 4M4 14v6h16v-6',
  preferences: 'M12 3v3m0 12v3M3 12h3m12 0h3M5.64 5.64l2.12 2.12m8.48 8.48 2.12 2.12m0-12.72-2.12 2.12m-8.48 8.48-2.12 2.12M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
  availability: 'M12 8v4l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 2v3m8-3v3',
  allocation: 'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-5 2v4',
  readiness: 'm5 12 4 4L19 6M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z',
  calendar: 'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 14h3m2 0h3m-8 3h3',
  approvals: 'M8 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3M8 12l3 3L21 5m-1-2v5h-5',
  reports: 'M4 20h16M6 16v-4m4 4V8m4 8v-6m4 6V4',
  users: 'M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2M9.5 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM17 11l2 2 4-4',
  audit: 'M4 4h16v16H4zM8 8h8M8 12h8m-8 4h5',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4',
  menu: 'M4 6h16M4 12h16M4 18h16',
  collapse: 'm15 18-6-6 6-6',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  timetable: 'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 14h3m2 0h3m-8 3h3',
  shield: 'M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11ZM9 12l2 2 4-4',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4m-4 4v2',
  eye: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  user: 'M20 21a8 8 0 0 0-16 0m8-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
};

export default function BrandIcon({ name, ...props }: SVGProps<SVGSVGElement> & { name: keyof typeof paths }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" {...props}><path d={paths[name]} /></svg>;
}
