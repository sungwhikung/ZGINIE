const PATHS = {
  home: 'M4 11 12 4l8 7v9h-5v-6H9v6H4z',
  books: 'M5 4h4v16H5zM9 4h4v16H9zM13.5 5l4-1 3.500 15.200-4 1z',
  paper: 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h5',
  bag: 'M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.500 20a7.500 7.500 0 0 1 15 0',
  search: 'M10.500 17a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13zM20 20l-4.800-4.800',
  heart: 'M12 20s-7.500-4.600-7.500-10A4.300 4.300 0 0 1 12 7.300 4.300 4.300 0 0 1 19.500 10c0 5.400-7.500 10-7.500 10z',
  left: 'm14.500 5-7 7 7 7',
  right: 'm9.500 5 7 7-7 7',
  pause: 'M8 5v14M16 5v14',
  play: 'M7 4.500v15l12-7.500z',
} as const;

export function Icon({ name, filled }: { name: keyof typeof PATHS; filled?: boolean }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" fill={filled ? 'currentColor' : 'none'}>
      <path d={PATHS[name]} />
    </svg>
  );
}
