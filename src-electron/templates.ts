import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../frontend/src-tauri/templates/', import.meta.url);
type Template = {
  name: string;
  sections: { title: string; instruction: string; format: string; item_format?: string }[];
};
const templates: Template[] = readdirSync(fileURLToPath(root))
  .filter((name) => name.endsWith('.json'))
  .map((name) => JSON.parse(readFileSync(new URL(name, root), 'utf8')) as Template);
export default templates;
