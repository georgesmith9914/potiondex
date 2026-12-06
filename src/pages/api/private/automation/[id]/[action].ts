import type { APIRoute } from 'astro';
import { automationRoute } from '../../../../../utils/automation-runtime';

export const prerender = false;
export const ALL: APIRoute = ({ request, params }) => automationRoute(request, params.id, params.action);
export const GET = ALL;
export const POST = ALL;