/** An answer that is not 200: the HTTP status, and the code for {"error": "<code>"}. */
export class HelperError extends Error {
  constructor(status, code) {
    super(code);
    this.name = "HelperError";
    this.status = status;
    this.code = code;
  }
}
