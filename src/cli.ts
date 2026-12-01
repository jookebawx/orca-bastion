/** File names of Orca's bundled CLI in `<resources>/bin`, most likely first. Linux ships it as `orca-ide`, since `orca` there is the GNOME screen reader. */
export function cliNames(platform: string): string[] {
  if (platform === 'win32') return ['orca.exe']
  return platform === 'linux' ? ['orca-ide', 'orca'] : ['orca']
}
