# Third-party notices

Factory is under the [MIT license](LICENSE). These parts were copied from other
projects and keep their own licenses.

| What                             | Where in this repo                                                | Source                                                    | License                                                    |
| -------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------- |
| T3 Code UI files                 | `packages/ui/src/vendor/t3code/`                                  | [pingdotgg/t3code](https://github.com/pingdotgg/t3code)   | MIT: [vendor/t3code/LICENSE](vendor/t3code/LICENSE)        |
| shadcn/ui and coss ui components | `packages/ui/src/components/`, `packages/ui/src/styles/agent.css` | [shadcn-ui/ui](https://github.com/shadcn-ui/ui), coss ui  | MIT: [LICENSES.md](packages/ui/src/components/LICENSES.md) |
| Agent skills                     | `.agents/skills/`                                                 | [mattpocock/skills](https://github.com/mattpocock/skills) | MIT: below                                                 |

The pinned commit of each copy is in `vendor/t3code/lock.json`,
`packages/ui/src/components/NOTES.md` and `skills-lock.json`.

Packages that pnpm installs are not part of this repo. Each one ships with its
own license.

## mattpocock/skills

```text
MIT License

Copyright (c) 2026 Matt Pocock

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
