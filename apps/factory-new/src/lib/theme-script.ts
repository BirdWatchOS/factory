// The script that sets the theme before the first paint. Import-free apart from the cookie names,
// because the root layout (app/layout.tsx) puts it in every page's static HTML.
//
// It resolves System from the media query, sets the html class, color-scheme and
// <meta name="theme-color">, follows later system changes, and writes the factory_tz cookie.
import { UI_COOKIES } from "~/lib/ui-cookies";

export const DARK_QUERY = "(prefers-color-scheme: dark)";
export const THEME_COLORS = { light: "#fcfcfc", dark: "#000000" } as const;

// Kept tiny and dependency free: it runs inline before anything else on the page.
export const THEME_SCRIPT = `(function(){var d=document.documentElement,m=window.matchMedia("${DARK_QUERY}");function c(){var r=document.cookie.match(/(?:^|;\\s*)${UI_COOKIES.theme}=([^;]*)/);return r?decodeURIComponent(r[1]):"system"}function a(){var t=c(),k=t==="dark"||(t!=="light"&&m.matches);d.classList.toggle("dark",k);d.style.colorScheme=k?"dark":"light";var e=document.querySelector('meta[name="theme-color"]');if(!e){e=document.createElement("meta");e.name="theme-color";document.head.appendChild(e)}e.content=k?"${THEME_COLORS.dark}":"${THEME_COLORS.light}"}a();m.addEventListener("change",a);try{var z=Intl.DateTimeFormat().resolvedOptions().timeZone;if(z)document.cookie="${UI_COOKIES.tz}="+encodeURIComponent(z)+"; path=/; max-age=31536000; samesite=lax"+(location.protocol==="https:"?"; secure":"")}catch(_){}})();`;
