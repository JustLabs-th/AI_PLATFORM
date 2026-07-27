// Minimal ambient types for prismjs — @types/prismjs couldn't be installed
// (registry proxy rejected the request in this environment), and we only
// use a tiny slice of the Prism API (highlight() + languages.python).
declare module "prismjs" {
  interface PrismLanguages {
    [name: string]: unknown;
  }
  interface PrismStatic {
    languages: PrismLanguages;
    highlight(code: string, grammar: unknown, language: string): string;
  }
  const Prism: PrismStatic;
  export default Prism;
}

declare module "prismjs/components/prism-python";
