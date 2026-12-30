/** Whether a path from the sandbox is an ordinary one inside its folder, on Windows too. */
export function safe(path: string): boolean {
  return (
    path.length <= 180 &&
    path.split("/").every((part) => part !== "" && !/[<>:"|?*\\\u0000-\u001f]|[. ]$/.test(part) && !/^(con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)(\.|$)/i.test(part))
  );
}
