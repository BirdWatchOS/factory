// A Streamdown code highlighter that loads Shiki only when a message shows its first code block.
// @streamdown/code imports Shiki's core, its language table and its JavaScript regex engine at the
// top level; imported statically it put about 720 kB in front of every message list. This plugin
// has the same shape, answers supportsLanguage from a static list, and its first highlight loads
// Shiki.
// It highlights as @streamdown/code does (Shiki's tokens with two themes, through the JavaScript
// regex engine), but in Shiki's synchronous core: once a language's grammar and the two themes
// have loaded, any code in that language is highlighted at once (highlightNow), so a code block
// drawn after that paints in its colours on its first frame. warmCodeHighlighter loads that code
// before a block asks for it: a task's panel passes it its description's languages
// (fencedLanguages), so the panel loads Shiki only for a description with code.
// @streamdown/code keeps a failed load of a language's or a theme's code for good, so one load
// that fails offline left that language unhighlighted until a reload. This file waits while the
// browser is offline and forgets a failure, so the next block tries again. Until then the block
// shows plain code.
// Ours, written for Factory.
import type {
  BundledLanguage,
  CodeHighlighterPlugin,
  HighlightOptions,
  ThemeInput,
} from "streamdown";

/**
 * The languages @streamdown/code highlights: every key of Shiki 4.6's bundledLanguages (ids and
 * aliases). apps/factory/src/components/message-text.test.tsx checks it against the plugin.
 */
export const CODE_LANGUAGES: readonly BundledLanguage[] = [
  "abap",
  "actionscript-3",
  "ada",
  "ahk",
  "ahk2",
  "angular-html",
  "angular-ts",
  "apache",
  "apex",
  "apl",
  "applescript",
  "ara",
  "asciidoc",
  "asm",
  "astro",
  "awk",
  "ballerina",
  "bat",
  "beancount",
  "berry",
  "bibtex",
  "bicep",
  "bird2",
  "blade",
  "bsl",
  "c",
  "c3",
  "cadence",
  "cairo",
  "chapel",
  "clarity",
  "clojure",
  "cmake",
  "cobol",
  "codeowners",
  "codeql",
  "coffee",
  "common-lisp",
  "coq",
  "cpp",
  "crystal",
  "csharp",
  "css",
  "csv",
  "cue",
  "cypher",
  "d",
  "dart",
  "dax",
  "desktop",
  "diff",
  "docker",
  "dotenv",
  "dream-maker",
  "edge",
  "elixir",
  "elm",
  "emacs-lisp",
  "erb",
  "erlang",
  "fennel",
  "fish",
  "fluent",
  "fortran-fixed-form",
  "fortran-free-form",
  "fsharp",
  "gdresource",
  "gdscript",
  "gdshader",
  "genie",
  "gherkin",
  "git-commit",
  "git-rebase",
  "gleam",
  "glimmer-js",
  "glimmer-ts",
  "glsl",
  "gn",
  "gnuplot",
  "go",
  "graphql",
  "groovy",
  "hack",
  "haml",
  "handlebars",
  "haskell",
  "haxe",
  "hcl",
  "hjson",
  "hlsl",
  "html",
  "html-derivative",
  "http",
  "hurl",
  "hxml",
  "hy",
  "imba",
  "ini",
  "java",
  "javascript",
  "jinja",
  "jison",
  "json",
  "json5",
  "jsonc",
  "jsonl",
  "jsonnet",
  "jssm",
  "jsx",
  "julia",
  "just",
  "kdl",
  "kotlin",
  "kusto",
  "latex",
  "lean",
  "less",
  "liquid",
  "llvm",
  "log",
  "logo",
  "lua",
  "luau",
  "make",
  "markdown",
  "marko",
  "matlab",
  "mdc",
  "mdx",
  "mermaid",
  "mipsasm",
  "mojo",
  "moonbit",
  "move",
  "narrat",
  "nextflow",
  "nextflow-groovy",
  "nginx",
  "nim",
  "nix",
  "nsis",
  "nushell",
  "objective-c",
  "objective-cpp",
  "ocaml",
  "odin",
  "openscad",
  "org",
  "pascal",
  "perl",
  "php",
  "pkl",
  "plsql",
  "po",
  "polar",
  "postcss",
  "powerquery",
  "powershell",
  "prisma",
  "prolog",
  "proto",
  "pug",
  "puppet",
  "purescript",
  "python",
  "qml",
  "qmldir",
  "qss",
  "r",
  "racket",
  "raku",
  "razor",
  "rbs",
  "reg",
  "regexp",
  "rel",
  "riscv",
  "ron",
  "rosmsg",
  "rst",
  "ruby",
  "rust",
  "sas",
  "sass",
  "scala",
  "scheme",
  "scss",
  "sdbl",
  "shaderlab",
  "shellscript",
  "shellsession",
  "smalltalk",
  "smithy",
  "solidity",
  "soy",
  "sparql",
  "splunk",
  "sql",
  "ssh-config",
  "stata",
  "stylus",
  "surrealql",
  "svelte",
  "swift",
  "system-verilog",
  "systemd",
  "talonscript",
  "tasl",
  "tcl",
  "templ",
  "terraform",
  "tex",
  "toml",
  "ts-tags",
  "tsv",
  "tsx",
  "turtle",
  "twig",
  "typescript",
  "typespec",
  "typst",
  "v",
  "vala",
  "vb",
  "verilog",
  "vhdl",
  "viml",
  "vue",
  "vue-html",
  "vue-vine",
  "vyper",
  "wasm",
  "wenyan",
  "wgsl",
  "wikitext",
  "wit",
  "wolfram",
  "xml",
  "xsl",
  "yaml",
  "zenscript",
  "zig",
  "actionscript",
  "as3",
  "ahk1",
  "adoc",
  "batch",
  "cmd",
  "be",
  "bird",
  "1c",
  "cdc",
  "chpl",
  "clj",
  "ql",
  "coffeescript",
  "lisp",
  "c++",
  "c#",
  "cs",
  "cql",
  "dockerfile",
  "elisp",
  "erl",
  "ftl",
  "f",
  "for",
  "f77",
  "f90",
  "f95",
  "f03",
  "f08",
  "f18",
  "f#",
  "fs",
  "tscn",
  "tres",
  "gd",
  "gjs",
  "gts",
  "gql",
  "hbs",
  "hs",
  "properties",
  "js",
  "cjs",
  "mjs",
  "fsl",
  "jl",
  "justfile",
  "kt",
  "kts",
  "kql",
  "lean4",
  "makefile",
  "md",
  "mmd",
  "mips",
  "mbt",
  "mbti",
  "nar",
  "nf",
  "nu",
  "objc",
  "scad",
  "pot",
  "potx",
  "ps",
  "ps1",
  "pwsh",
  "protobuf",
  "jade",
  "py",
  "perl6",
  "ruby-signature",
  "regex",
  "rb",
  "rs",
  "1c-query",
  "shader",
  "bash",
  "sh",
  "shell",
  "zsh",
  "console",
  "closure-templates",
  "spl",
  "styl",
  "surql",
  "talon",
  "tf",
  "tfvars",
  "lit",
  "ts",
  "cts",
  "mts",
  "tsp",
  "typ",
  "vim",
  "vimscript",
  "vy",
  "文言",
  "mediawiki",
  "wiki",
  "wl",
  "yml",
] as BundledLanguage[];

const LANGUAGES = new Set<string>(CODE_LANGUAGES);

// GitHub's themes whose every token colour has a 4.5:1 contrast on the code block's background
// (WCAG AA): light on zinc-50 and dark on near-black. The plugin's defaults, github-light and
// github-dark, fall short (github-light's keyword red is 4.38:1 on zinc-50, its orange 3.34:1;
// github-dark's comments 3.98:1). Streamdown takes the themes from here (getThemes).
const THEMES: [ThemeInput, ThemeInput] = ["github-light-high-contrast", "github-dark-default"];

/**
 * Loads code. Offline, a failed load waits until the browser is back online and tries again, so
 * nothing is logged and the caller keeps its plain code meanwhile. Online, a failure rejects.
 */
function loadWhenOnline<T>(load: () => Promise<T>): Promise<T> {
  return load().catch((error: unknown) => {
    if (typeof window === "undefined" || navigator.onLine) throw error;
    return new Promise<T>((resolve, reject) => {
      window.addEventListener("online", () => loadWhenOnline(load).then(resolve, reject), {
        once: true,
      });
    });
  });
}

type Shiki = typeof import("shiki");
type Highlighter = ReturnType<Shiki["createHighlighterCoreSync"]>;
type Result = NonNullable<ReturnType<CodeHighlighterPlugin["highlight"]>>;

interface Loaded {
  shiki: Shiki;
  /** Shiki's core, which highlights at once: grammars and themes go in as they load. */
  highlighter: Highlighter;
  /** Each language id and alias, as its language's id. */
  ids: Map<string, string>;
}

let loaded: Loaded | null = null;
let loading: Promise<Loaded> | null = null;

/** Loads Shiki once. A failed load is forgotten: the next tries again. */
function loadCode(): Promise<Loaded> {
  loading ??= loadWhenOnline(() => import("shiki")).then(
    (shiki) => {
      const ids = new Map<string, string>();
      for (const info of shiki.bundledLanguagesInfo) {
        ids.set(info.id, info.id);
        for (const alias of info.aliases ?? []) ids.set(alias, info.id);
      }
      loaded = {
        shiki,
        // The JavaScript engine works without WebAssembly and at once, as @streamdown/code's does.
        highlighter: shiki.createHighlighterCoreSync({
          themes: [],
          langs: [],
          engine: shiki.createJavaScriptRegexEngine({ forgiving: true }),
        }),
        ids,
      };
      return loaded;
    },
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

/** Loads @streamdown/code, the plugin this one stands in for (its tests compare the two). */
export function loadCodeHighlighter(): Promise<CodeHighlighterPlugin> {
  return import("@streamdown/code").then(({ code }) => code);
}

/** A language as its grammar's id ("ts" is "typescript"); one Shiki has no grammar for is "". */
function languageId(language: string): string {
  const name = language.trim().toLowerCase();
  if (!LANGUAGES.has(name)) return "";
  return loaded?.ids.get(name) ?? name;
}

/** A theme's name: a named theme, or the name inside a theme given as an object. */
function themeName(theme: ThemeInput): string {
  return typeof theme === "string" ? theme : (theme.name ?? "custom");
}

/** The key of a language with two themes, whose code is in Shiki's core once it is prepared. */
function preparedKey(language: string, themes: HighlightOptions["themes"]): string {
  return [languageId(language), themeName(themes[0]), themeName(themes[1])].join("\n");
}

// The languages with themes whose code is in Shiki's core, and the loads under way.
const prepared = new Set<string>();
const preparing = new Map<string, Promise<void>>();

/**
 * Loads the code a highlight needs (its language's grammar and its two themes) into Shiki's core.
 * Returns null once it is there. A failed load is forgotten, so the next block with that language
 * tries again.
 */
function prepare(
  code: Loaded,
  language: string,
  themes: HighlightOptions["themes"],
): Promise<void> | null {
  const key = preparedKey(language, themes);
  if (prepared.has(key)) return null;
  const current = preparing.get(key);
  if (current) return current;
  const id = languageId(language);
  const languages: Record<string, () => Promise<{ default: unknown }>> =
    code.shiki.bundledLanguages;
  const themeTable: Record<string, () => Promise<{ default: unknown }>> = code.shiki.bundledThemes;
  const loads = (): Promise<[unknown, ...unknown[]]> =>
    Promise.all([
      // A language Shiki has no grammar for is highlighted as plain text, which needs none.
      id && Object.hasOwn(languages, id)
        ? languages[id]?.().then((module) => module.default)
        : null,
      ...themes.map((theme) =>
        typeof theme !== "string"
          ? theme
          : Object.hasOwn(themeTable, theme)
            ? themeTable[theme]?.().then((module) => module.default)
            : null,
      ),
    ]);
  const next = loadWhenOnline(loads).then(
    ([grammar, ...themeCode]) => {
      const { highlighter } = code;
      if (grammar)
        highlighter.loadLanguageSync(grammar as Parameters<Highlighter["loadLanguageSync"]>[0]);
      for (const theme of themeCode) {
        if (theme && !highlighter.getLoadedThemes().includes(themeName(theme as ThemeInput))) {
          highlighter.loadThemeSync(theme as Parameters<Highlighter["loadThemeSync"]>[0]);
        }
      }
      prepared.add(key);
      preparing.delete(key);
    },
    (error: unknown) => {
      preparing.delete(key);
      throw error;
    },
  );
  preparing.set(key, next);
  return next;
}

/** How many highlighted blocks are kept, newest last. */
const KEPT = 256;
const results = new Map<string, Result>();

function resultKey(options: HighlightOptions): string {
  return `${preparedKey(options.language, options.themes)}\n${options.code}`;
}

/**
 * The code's colours now, or null when the highlighter has not loaded its language or themes yet:
 * a block whose language and themes have loaded is highlighted on its first draw. Never loads
 * anything; highlight (or warmCodeHighlighter) does.
 */
export function highlightNow(options: HighlightOptions): Result | null {
  const key = resultKey(options);
  const known = results.get(key);
  if (known) {
    results.delete(key);
    results.set(key, known);
    return known;
  }
  if (!loaded || !prepared.has(preparedKey(options.language, options.themes))) return null;
  const { highlighter } = loaded;
  const id = languageId(options.language);
  const result = highlighter.codeToTokens(options.code, {
    lang: id && highlighter.getLoadedLanguages().includes(id) ? id : "text",
    themes: { light: themeName(options.themes[0]), dark: themeName(options.themes[1]) },
  });
  // A block still streaming is drawn again with more code: only whole blocks are kept.
  if (!options.isIncomplete) {
    results.set(key, result);
    if (results.size > KEPT) {
      const oldest = results.keys().next().value;
      if (oldest !== undefined) results.delete(oldest);
    }
  }
  return result;
}

/** The languages of the fenced code blocks in Markdown text ("```ts" is ts). */
export function fencedLanguages(markdown: string): string[] {
  const found = new Set<string>();
  for (const match of markdown.matchAll(/^ {0,3}(?:`{3,}|~{3,})[ \t]*([^\s`{]+)/gm)) {
    const language = match[1]?.toLowerCase();
    if (language && LANGUAGES.has(language)) found.add(language);
  }
  return [...found];
}

/** The grammars of `languages` (Streamdown's code language names) and the two themes have loaded. */
export function codeHighlighterReady(languages: readonly string[]): boolean {
  return (
    loaded !== null &&
    (languages.length > 0 ? languages : ["text"]).every((language) =>
      prepared.has(preparedKey(language, THEMES)),
    )
  );
}

/**
 * Starts loading the highlighter, with the grammars of `languages`, before a code block asks: a
 * block whose code has loaded by its first draw paints in its colours. Resolves once it has
 * loaded, or failed to; failures are only logged. Offline, it resolves when the code has loaded
 * after the browser is back online.
 */
export function warmCodeHighlighter(languages: readonly string[] = []): Promise<void> {
  return loadCode()
    .then((code) =>
      Promise.all(
        // Plain text needs only the themes.
        (languages.length > 0 ? languages : ["text"]).map((language) =>
          prepare(code, language, THEMES),
        ),
      ),
    )
    .then(
      () => {},
      (error: unknown) => {
        console.error("Couldn't load the code highlighter:", error);
      },
    );
}

export const lazyCodeHighlighter: CodeHighlighterPlugin = {
  name: "shiki",
  type: "code-highlighter",
  supportsLanguage: (language) => LANGUAGES.has(language.trim().toLowerCase()),
  getSupportedLanguages: () => [...CODE_LANGUAGES],
  getThemes: () => THEMES,
  highlight(options, callback) {
    const now = highlightNow(options);
    if (now) return now;
    loadCode()
      .then(async (code) => {
        await prepare(code, options.language, options.themes);
        const result = highlightNow(options);
        if (result) callback?.(result);
      })
      .catch((error: unknown) => {
        console.error("Couldn't load the code highlighter:", error);
      });
    return null;
  },
};
