import { getDatabase } from './databaseAdapter.js';

/**
 * 用后台「网页设置」里的站点标题替换 HTML 里的 <title>。
 *
 * 为什么需要：index.html 是构建产物，构建阶段访问不到数据库，
 * 因此 <title> 只能是写死的兜底值。浏览器解析到它就会先显示兜底值，
 * 几毫秒后前端脚本才用 /api/userConfig 的值覆盖，形成一次可见的标题跳变。
 * 这里在响应返回前就把标题换掉，浏览器第一帧拿到的就是实际配置值。
 *
 * 约束：
 * - 只处理 text/html，API 与静态资源直接放行；
 * - 任何异常都原样返回响应，不能因为标题注入导致整站不可用；
 * - 标题按 60 秒缓存，避免每次导航都读数据库。
 */
const CACHE_TTL_MS = 60 * 1000;
const SETTINGS_KEY = 'manage@sysConfig@page';

let cachedTitle = '';
let cachedAt = 0;

// 只做最小转义：标题会进 <title> 的文本节点，需防注入
function escapeTitle(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

async function readSiteTitle(env) {
    const now = Date.now();
    if (cachedAt && now - cachedAt < CACHE_TTL_MS) return cachedTitle;

    try {
        const db = getDatabase(env);
        const raw = await db.get(SETTINGS_KEY);
        const settings = raw ? JSON.parse(raw) : null;
        const item = (settings?.config || []).find(entry => entry.id === 'siteTitle');
        cachedTitle = typeof item?.value === 'string' ? item.value.trim() : '';
    } catch {
        // 读不到就用兜底值，不影响页面
        cachedTitle = '';
    }
    cachedAt = now;
    return cachedTitle;
}

export async function injectPageTitle(context, response) {
    try {
        if (!response || response.status !== 200) return response;
        const contentType = response.headers.get('content-type') || '';
        if (!contentType.includes('text/html')) return response;

        const title = await readSiteTitle(context.env);
        if (!title) return response;

        const html = await response.text();
        const replaced = html.replace(/<title>[^<]*<\/title>/i, `<title>${escapeTitle(title)}</title>`);
        if (replaced === html) return response;

        // 重建响应：body 已被读取，必须用新文本；标头沿用原响应
        return new Response(replaced, { status: response.status, headers: response.headers });
    } catch {
        return response;
    }
}
