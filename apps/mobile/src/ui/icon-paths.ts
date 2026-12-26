// The web app's stroke icons (apps/web/src/app/ui/icons.ts), as data: 24 grid, 1.75 stroke, round caps.
// Generated from the web set; keep the two in step when an icon is added.

export type Shape =
  ['path', string] | ['circle', number, number, number] | ['rect', number, number, number, number, number];

export const ICONS = {
  megaphone: [
    ['path', 'm3 11 18-5v12L3 14v-3z'],
    ['path', 'M11.6 16.8a3 3 0 1 1-5.8-1.6'],
  ],
  handshake: [
    ['path', 'm11 17 2 2a1 1 0 1 0 3-3'],
    [
      'path',
      'm14 14 2.5 2.5a1 1 0 1 0 3-3l-3.88-3.88a3 3 0 0 0-4.24 0l-.88.88a1 1 0 1 1-3-3l2.81-2.81a5.79 5.79 0 0 1 7.06-.87l.47.28a2 2 0 0 0 1.42.25L21 4',
    ],
    ['path', 'm21 3 1 11h-2'],
    ['path', 'M3 3 2 14l6.5 6.5a1 1 0 1 0 3-3'],
    ['path', 'M3 4h8'],
  ],
  menu: [['path', 'M4 6h16M4 12h16M4 18h16']],
  x: [['path', 'M18 6 6 18M6 6l12 12']],
  search: [
    ['circle', 11, 11, 8],
    ['path', 'm21 21-4.3-4.3'],
  ],
  'arrow-left': [['path', 'm12 19-7-7 7-7M19 12H5']],
  message: [['path', 'M7.9 20A9 9 0 1 0 4 16.1L2 22Z']],
  filter: [['path', 'M3 5h18M6 12h12M10 19h4']],
  info: [
    ['circle', 12, 12, 9],
    ['path', 'M12 11v6M12 7.5h.01'],
  ],
  'building-search': [
    ['path', 'M10 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v4'],
    ['path', 'M8 7.5h1M12 7.5h.01M8 11.5h1M8 15.5h.01'],
    ['circle', 15.5, 15.5, 3.5],
    ['path', 'M18.2 18.2 21 21'],
  ],
  'contact-card': [
    ['rect', 2.5, 4.5, 19, 15, 2],
    ['circle', 8.5, 10.5, 2],
    ['path', 'M5.5 16c.3-1.6 1.5-2.5 3-2.5s2.7.9 3 2.5'],
    ['path', 'M15 10h3.5M15 14h3.5'],
  ],
  users: [
    ['path', 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2'],
    ['circle', 9, 7, 4],
    ['path', 'M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75'],
  ],
  calendar: [
    ['rect', 3, 4, 18, 18, 2],
    ['path', 'M16 2v4M8 2v4M3 10h18'],
  ],
  building: [['path', 'M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6']],
  chart: [
    ['path', 'M3 3v18h18'],
    ['path', 'm7 14 4-4 4 4 5-6'],
  ],
  inbox: [
    ['path', 'M22 12h-6l-2 3h-4l-2-3H2'],
    [
      'path',
      'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z',
    ],
  ],
  list: [['path', 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01']],
  bell: [
    ['path', 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9'],
    ['path', 'M10.3 21a1.94 1.94 0 0 0 3.4 0'],
  ],
  sliders: [['path', 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6']],
  wallet: [
    ['rect', 2, 5, 20, 14, 2],
    ['path', 'M16 12h2M2 10h20'],
  ],
  globe: [
    ['circle', 12, 12, 10],
    ['path', 'M2 12h20M12 2a15.3 15.3 0 0 1 0 20M12 2a15.3 15.3 0 0 0 0 20'],
  ],
  moon: [['path', 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z']],
  sun: [
    ['circle', 12, 12, 4],
    [
      'path',
      'M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41',
    ],
  ],
  phone: [
    [
      'path',
      'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2Z',
    ],
  ],
  clock: [
    ['circle', 12, 12, 9],
    ['path', 'M12 7v5l3 2'],
  ],
  user: [
    ['circle', 12, 8, 4],
    ['path', 'M4 21a8 8 0 0 1 16 0'],
  ],
  key: [
    ['circle', 7.5, 15.5, 4.5],
    ['path', 'm10.7 12.3 9.8-9.8M17 6l3 3M14.5 8.5l2 2'],
  ],
  chevron: [['path', 'm6 9 6 6 6-6']],
  mail: [
    ['rect', 3, 5, 18, 14, 2],
    ['path', 'm3 7 9 6 9-6'],
  ],
  logout: [['path', 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9']],
  upload: [['path', 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12']],
  check: [['path', 'M20 6 9 17l-5-5']],
  org: [
    ['rect', 9, 2, 6, 5, 1],
    ['rect', 2, 17, 6, 5, 1],
    ['rect', 16, 17, 6, 5, 1],
    ['path', 'M12 7v5M5 17v-3h14v3'],
  ],
} satisfies Record<string, Shape[]>;

export type IconName = keyof typeof ICONS;
