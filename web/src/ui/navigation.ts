/** Shared tool switcher. Native popovers support Escape, outside clicks and focus return. */
const tools = [
  ["", "Home", "M3 9l7-6 7 6v8H3z"],
  ["master", "Master", "M10 2a8 8 0 1 0 .01 0M10 8a2 2 0 1 0 .01 0"],
  ["studio", "Studio", "M3 5h14M3 10h9M6 15h11"],
  ["analyze", "Analyze", "M4 16V9M8 16V4M12 16v-6M16 16V7"],
  ["stems", "Stems", "M4 4v12M8 7v6M12 3v14M16 6v8"],
  ["listen", "Listening test", "M3 15v-5a7 7 0 0 1 14 0v5M3 12h3v5H3zM17 12h-3v5h3z"],
  ["level", "Match loudness", "M3 6h14M3 10h14M3 14h14"],
  ["convert", "Convert", "M3 6h14l-4-4M17 14H3l4 4"],
];
const menu = document.createElement("nav");
menu.id = "tool-menu";
menu.popover = "auto";
menu.setAttribute("aria-label", "Tools");
for (const [page, name, path] of tools) {
  const link = document.createElement("a");
  link.href = page ? `./${page}.html` : "./";
  if (location.pathname.replace(/index\.html$/, "") === link.pathname) link.setAttribute("aria-current", "page");
  link.innerHTML = `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="${path}"/></svg>`;
  link.append(name);
  menu.append(link);
}
document.body.append(menu);
