function headersToObject(headers) {
  const out = {};
  headers.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

function buildForwardRequest(request, targetUrl, hop) {
  const url = new URL(request.url);
  const headers = new Headers(request.headers);
  headers.set('x-esa-er-hop', String(hop + 1));
  headers.set('x-opennext-initial-url', request.url);
  headers.set('x-opennext-resolved-routes', JSON.stringify([{ route: url.pathname, type: 'page' }]));
  headers.set('x-opennext-rewrite-status-code', '200');
  headers.set('x-opennext-request-id', `probe-${Date.now()}`);
  headers.set('x-middleware-response-custom', 'from-esa-edge');
  headers.set('x-opennext-next-config-response-custom', 'from-next-config');
  headers.set('x-forwarded-host', url.host);
  if (!headers.has('cookie')) {
    headers.set('cookie', 'esa_probe_cookie=from_edge');
  }
  if (!headers.has('authorization')) {
    headers.set('authorization', 'Bearer esa-probe-token');
  }

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  return new Request(targetUrl, {
    method: request.method,
    headers,
    body: hasBody ? request.body : undefined,
    redirect: 'manual',
  });
}

export default {
  async fetch(request, context, env) {
    const url = new URL(request.url);
    const hop = Number(request.headers.get('x-esa-er-hop') || '0');

    // 防循环探测：如果同域 fetch 重新打回了 ER 而不是穿透到 EFC，立刻返回诊断 JSON
    if (hop >= 1) {
      return Response.json(
        {
          ok: false,
          looped: true,
          hop,
          runtime: 'esa-edge-routine',
          message: 'Same-origin fetch() looped back into ER instead of forwarding to EFC!',
          url: request.url,
          headers: headersToObject(request.headers),
        },
        {
          status: 200,
          headers: { 'x-er-loop-detected': 'true' },
        }
      );
    }

    // 1. 边缘直出：不回源 EFC
    if (url.pathname === '/' || url.pathname === '/edge-only') {
      return Response.json({
        ok: true,
        runtime: 'esa-edge-routine',
        pathname: url.pathname,
        endpoints: {
          '/edge-only': '边缘函数直接返回（验证 edgeFunctionFirst 生效）',
          '/probe': '同域 fetch(request) 透传到 EFC + 验证 OpenNext/Cookie/Auth 请求头透传',
          '/rewrite-test': '内部 Rewrite 到 /rewritten-target?from=edge 并转发到 EFC',
          '/als-test': '验证 node:async_hooks (AsyncLocalStorage) 是否可用',
          '/node-apis-test': '一次性验证 OpenNext 外部中间件依赖的全部 Node/Web API（async_hooks/buffer/process/crypto/path/URLPattern/waitUntil）',
          '/env-test': '探测 (request, context, env) 运行时签名与可用属性',
        },
      });
    }

    // 2. 探测运行时参数签名 (request, context, env)
    if (url.pathname === '/env-test') {
      return Response.json({
        ok: true,
        runtime: 'esa-edge-routine',
        contextType: typeof context,
        contextKeys: context && typeof context === 'object' ? Object.keys(context) : [],
        hasContextWaitUntil: typeof context?.waitUntil === 'function',
        envType: typeof env,
        envKeys: env && typeof env === 'object' ? Object.keys(env) : [],
        hasEnvAssetsFetch: typeof env?.Assets?.fetch === 'function',
        hasEnvWaitUntil: typeof env?.waitUntil === 'function',
        requestInfo: request.info ?? null,
      });
    }

    // 3. 验证 node:async_hooks (AsyncLocalStorage)
    if (url.pathname === '/als-test') {
      try {
        const mod = await import('node:async_hooks');
        const ALS = mod.AsyncLocalStorage;
        if (typeof ALS !== 'function') {
          return Response.json({
            ok: false,
            supported: false,
            reason: 'AsyncLocalStorage is not a constructor',
            exports: Object.keys(mod || {}),
          });
        }
        const als = new ALS();
        const result = await als.run({ traceId: 'esa-als-ok' }, async () => {
          await Promise.resolve();
          return als.getStore();
        });
        return Response.json({
          ok: true,
          supported: true,
          store: result,
        });
      } catch (err) {
        return Response.json({
          ok: false,
          supported: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // 3.5 一次性验证 OpenNext 外部中间件依赖的全部 Node/Web API
    if (url.pathname === '/node-apis-test') {
      const probe = async (fn) => {
        try {
          return { ok: true, value: await fn() };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      };

      const results = {
        async_hooks_ALS: await probe(async () => {
          const { AsyncLocalStorage } = await import('node:async_hooks');
          const als = new AsyncLocalStorage();
          return als.run({ id: 'als-ok' }, async () => {
            await Promise.resolve();
            return als.getStore();
          });
        }),
        node_buffer: await probe(async () => {
          const { Buffer } = await import('node:buffer');
          return Buffer.from('esa-edge').toString('base64');
        }),
        node_process: await probe(async () => {
          const proc = await import('node:process');
          return { hasEnv: typeof proc.env === 'object', hasDefault: typeof proc.default === 'object' };
        }),
        node_crypto: await probe(async () => {
          const { createHash } = await import('node:crypto');
          return createHash('sha256').update('esa').digest('hex').slice(0, 16);
        }),
        node_path: await probe(async () => {
          const p = await import('node:path');
          const join = p.posix?.join || p.join || p.default?.join;
          return join('/a', 'b');
        }),
        web_crypto_subtle: await probe(async () => {
          const data = new TextEncoder().encode('esa');
          const digest = await crypto.subtle.digest('SHA-256', data);
          return digest.byteLength;
        }),
        url_pattern: await probe(async () => {
          const pat = new URLPattern({ pathname: '/blog/:slug' });
          return pat.exec('https://example.com/blog/hello')?.pathname?.groups;
        }),
        context_waitUntil: await probe(async () => {
          if (typeof context?.waitUntil !== 'function') {
            throw new Error('context.waitUntil is not a function');
          }
          context.waitUntil(Promise.resolve('done'));
          return 'invoked';
        }),
      };

      const allOk = Object.values(results).every((r) => r.ok);
      return Response.json({ ok: allOk, runtime: 'esa-edge-routine', results });
    }

    // 4. 内部 Rewrite：改写路径与 query 后转发给 EFC
    if (url.pathname === '/rewrite-test') {
      const target = new URL('/rewritten-target', url.origin);
      target.searchParams.set('from', 'edge');
      target.searchParams.set('orig', url.pathname);
      try {
        const upstream = await fetch(buildForwardRequest(request, target.href, hop));
        const resHeaders = new Headers(upstream.headers);
        resHeaders.set('x-handled-by-er', 'rewrite');
        return new Response(upstream.body, {
          status: upstream.status,
          statusText: upstream.statusText,
          headers: resHeaders,
        });
      } catch (err) {
        return Response.json(
          {
            ok: false,
            stage: 'er-rewrite-fetch',
            error: err instanceof Error ? err.message : String(err),
          },
          { status: 502 }
        );
      }
    }

    // 5. 同域透传（/probe 及其他路径）：携带 OpenNext 内部头直接 fetch(request) 转发 EFC
    try {
      const upstream = await fetch(buildForwardRequest(request, request.url, hop));
      const resHeaders = new Headers(upstream.headers);
      resHeaders.set('x-handled-by-er', 'passthrough');
      return new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: resHeaders,
      });
    } catch (err) {
      return Response.json(
        {
          ok: false,
          stage: 'er-passthrough-fetch',
          error: err instanceof Error ? err.message : String(err),
        },
        { status: 502 }
      );
    }
  },
};
