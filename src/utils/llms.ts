import { fetchPosts, byOrder } from '~/utils/blog';
import { blogCategoryOrder, blogCategoryEnglish } from '~/navigation';
import postsEn from '~/data/llms/posts-en.json';
import type { Post } from '~/types';

// /llms.txt and /llms-ar.txt (llmstxt.org): the hand-written parts live in src/data/llms/*.txt; the list of posts —
// and, in Arabic, the list of videos — is generated here from the posts at build time, in Dr Mumen's groups,
// sub-groups and order (the `order` field, his index position), so the files never fall behind the site.
// Placeholders: {{POSTS}}, {{VIDEOS}}, {{UPDATED}}, {{UPDATED_AR}}.

const en = postsEn as Record<string, [string, string]>;
const kindAr = (p: Post) => (p.videoUrl ? 'فيديو' : p.gallery?.length ? 'نشرة مصورة' : 'مقالة');
const kindEn = (p: Post) => (p.videoUrl ? 'video' : p.gallery?.length ? 'illustrated leaflet' : 'article');

async function grouped() {
  const posts = (await fetchPosts()).sort(byOrder);
  return blogCategoryOrder
    .map((title) => ({ title, posts: posts.filter((p) => p.category?.title === title) }))
    .filter((g) => g.posts.length);
}

function listing(groups: Awaited<ReturnType<typeof grouped>>, line: (p: Post) => string, head: (t: string) => string) {
  const out: string[] = [];
  for (const g of groups) {
    out.push(`### ${head(g.title)}`);
    let sub: string | undefined;
    for (const p of g.posts) {
      if (p.subcategory !== sub) {
        sub = p.subcategory;
        if (sub) out.push(`#### ${sub}`);
      }
      out.push(line(p));
    }
    out.push('');
  }
  return out.join('\n').trim();
}

const arabicDigits = (s: string) => s.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);

export async function renderLlms(template: string, lang: 'en' | 'ar'): Promise<string> {
  const groups = await grouped();
  const today = new Date().toISOString().slice(0, 10);
  const posts =
    lang === 'ar'
      ? listing(groups, (p) => `- [${p.title}](/${p.slug}.md) — ${kindAr(p)}: ${p.excerpt ?? ''}`, (t) => t)
      : listing(
          groups,
          (p) => {
            const [titleEn, desc] = en[p.slug] ?? ['', ''];
            const label = titleEn ? `${p.title} — ${titleEn}` : p.title;
            return `- [${label}](/${p.slug}.md) — ${kindEn(p)}: ${desc || `(Arabic) ${p.excerpt ?? ''}`}`;
          },
          (t) => (blogCategoryEnglish[t] ? `${blogCategoryEnglish[t]} (${t})` : t)
        );
  const videos = groups
    .flatMap((g) => g.posts)
    .filter((p) => p.videoUrl)
    .map((p) => `- ${p.title}: ${p.videoUrl}`)
    .join('\n');
  return template
    .replace('{{POSTS}}', posts)
    .replace('{{VIDEOS}}', videos)
    .replace('{{UPDATED}}', today)
    .replace('{{UPDATED_AR}}', arabicDigits(today));
}
