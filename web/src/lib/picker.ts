/**
 * Phone file pickers filter by file type, and many report FLAC files as
 * "audio/x-flac" or as a plain file, so they were hidden. On touch devices
 * the audio file buttons show every file; one that can't be read gets the
 * page's usual "Couldn't read" message.
 */

export function relaxPickers(): void {
  if (!matchMedia("(pointer: coarse)").matches) return;
  for (const input of document.querySelectorAll<HTMLInputElement>('input[type=file][accept*="audio/"]')) {
    input.removeAttribute("accept");
  }
}
