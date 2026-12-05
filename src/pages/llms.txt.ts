import type { APIRoute } from 'astro';
import template from '~/data/llms/llms.txt?raw';
import { renderLlms } from '~/utils/llms';

// /llms.txt — generated at build from src/data/llms/llms.txt and the posts (see src/utils/llms.ts)
export const prerender = true;

export const GET: APIRoute = async () =>
  new Response(await renderLlms(template, 'en'), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
