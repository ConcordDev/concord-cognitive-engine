/**
 * The page policy for the Word panel (public/word/taskpane.html). It runs only
 * its own script and Microsoft's Office.js, talks only to Concord, and only
 * Microsoft's own sites may show it in a frame.
 */
export const WORD_PANEL_PATH = '/word/taskpane.html';
const OFFICE = 'https://*.officeapps.live.com https://*.office.com https://*.office365.com https://*.microsoft365.com https://*.cloud.microsoft https://*.sharepoint.com https://onedrive.live.com https://*.onedrive.live.com';
export const WORD_PANEL_CSP = [
  `default-src 'none'`,
  `script-src 'self' https://appsforoffice.microsoft.com`,
  `style-src 'self'`,
  `img-src 'self'`,
  `connect-src 'self'`,
  `base-uri 'none'`,
  `form-action 'none'`,
  `frame-ancestors ${OFFICE}`,
].join('; ');
