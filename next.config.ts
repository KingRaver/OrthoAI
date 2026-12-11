import type { NextConfig } from 'next';
import bundleAnalyzer from '@next/bundle-analyzer';
import { proxyBodyLimitBytes } from './app/lib/http/limits.mjs';

const nextConfig: NextConfig = {
  // ✅ Next.js 16 fixed config
  experimental: {
    optimizePackageImports: ['openai'],
    // R02-M1: the proxy keeps only the first 10 MB of a request body by default, which cut
    // large uploads short. It has to hold the largest upload a route accepts.
    proxyClientMaxBodySize: proxyBodyLimitBytes()
  },

  // Prevent Next/Turbopack from trying to bundle Chroma deps that ship TS/MD sources
  serverExternalPackages: [
    'chromadb',
    '@chroma-core/default-embed',
    '@chroma-core/ai-embeddings-common',
    '@huggingface/transformers',
    'onnxruntime-node',
    'sharp',
    // Bundled, it cannot find its own worker file and every PDF upload fails.
    'pdf-parse'
  ],

  images: {
    minimumCacheTTL: 3600
  },

  async headers() {
    return [
      {
        source: '/api/llm/:path*',
        headers: [
          { key: 'Cache-Control', value: 'no-cache' },
          { key: 'X-Accel-Buffering', value: 'no' }
        ]
      },
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          // R02-L1. The Content-Security-Policy needs a new value per request, so proxy.ts sets it.
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Permissions-Policy', value: 'microphone=(self), camera=(), geolocation=()' }
        ]
      }
    ];
  },

  transpilePackages: ['openai']
};

// `npm run analyze` writes the reports to .next/analyze/.
const withBundleAnalyzer = bundleAnalyzer({ enabled: process.env.ANALYZE === 'true', openAnalyzer: false });

export default withBundleAnalyzer(nextConfig);
