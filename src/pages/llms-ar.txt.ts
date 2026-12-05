import type { APIRoute } from 'astro';
import template from '~/data/llms/llms-ar.txt?raw';
import { renderLlms } from '~/utils/llms';

// /llms-ar.txt — generated at build from src/data/llms/llms-ar.txt and the posts (see src/utils/llms.ts)
export const prerender = true;

export const GET: APIRoute = async () =>
  new Response(await renderLlms(template, 'ar'), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
