// A Streamdown code highlighter that loads Shiki only when a message shows its first code block.
// @streamdown/code imports Shiki's core, its language table and its JavaScript regex engine at the
// top level; imported statically it put about 720 kB in front of every message list. This plugin
// has the same shape and answers supportsLanguage from a static list, and its first highlight
// loads the real plugin and hands the work to it.
// @streamdown/code keeps a failed load of a language's or a theme's code for good, so one load
// that fails offline left that language unhighlighted until a reload. This file loads that code
// first, waits while the browser is offline and forgets a failure, and only then hands a block to
// the real plugin, whose own loads then find the code already there. Until then the block shows
// plain code.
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
interface Loaded {
  plugin: CodeHighlighterPlugin;
  shiki: Shiki;
}

let loaded: Loaded | null = null;
let loading: Promise<Loaded> | null = null;

/** Loads @streamdown/code and Shiki's tables once. A failed load is forgotten: the next tries again. */
function loadCode(): Promise<Loaded> {
  loading ??= loadWhenOnline(() => Promise.all([import("@streamdown/code"), import("shiki")])).then(
    ([{ code }, shiki]) => {
      loaded = { plugin: code, shiki };
      return loaded;
    },
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

/** Loads @streamdown/code once. */
export function loadCodeHighlighter(): Promise<CodeHighlighterPlugin> {
  return loadCode().then(({ plugin }) => plugin);
}

// The language and theme code that has loaded, and the loads under way, by language and themes.
const prepared = new Set<string>();
const preparing = new Map<string, Promise<void>>();

/**
 * Loads the code a highlight needs (its language's grammar and its two themes) before the real
 * plugin asks for it. Returns null once it has loaded. A failed load is forgotten, so the next
 * block with that language tries again.
 */
function prepare(
  shiki: Shiki,
  language: string,
  themes: HighlightOptions["themes"],
): Promise<void> | null {
  const id = language.trim().toLowerCase();
  // A theme given as an object is already here; only named themes load.
  const names = themes.filter((theme): theme is string => typeof theme === "string");
  const key = [id, ...names].join("\n");
  if (prepared.has(key)) return null;
  const current = preparing.get(key);
  if (current) return current;
  const languages: Record<string, () => Promise<unknown>> = shiki.bundledLanguages;
  const themeTable: Record<string, () => Promise<unknown>> = shiki.bundledThemes;
  const loads = (): Promise<unknown[]> =>
    Promise.all([
      // An unknown language is highlighted as plain text, which needs no grammar.
      LANGUAGES.has(id) && Object.hasOwn(languages, id) ? languages[id]?.() : undefined,
      ...names.map((name) => (Object.hasOwn(themeTable, name) ? themeTable[name]?.() : undefined)),
    ]);
  const next = loadWhenOnline(loads).then(
    () => {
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

export const lazyCodeHighlighter: CodeHighlighterPlugin = {
  name: "shiki",
  type: "code-highlighter",
  supportsLanguage: (language) => LANGUAGES.has(language.trim().toLowerCase()),
  getSupportedLanguages: () => [...CODE_LANGUAGES],
  getThemes: () => THEMES,
  highlight(options, callback) {
    if (loaded && prepare(loaded.shiki, options.language, options.themes) === null) {
      return loaded.plugin.highlight(options, callback);
    }
    loadCode()
      .then(async (code) => {
        await prepare(code.shiki, options.language, options.themes);
        // A cached result comes back at once instead of through the callback.
        const result = code.plugin.highlight(options, callback);
        if (result) callback?.(result);
      })
      .catch((error: unknown) => {
        console.error("Couldn't load the code highlighter:", error);
      });
    return null;
  },
};
