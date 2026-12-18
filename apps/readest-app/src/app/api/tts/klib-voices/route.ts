import { NextRequest, NextResponse } from 'next/server';
import { LOCAL_VOICE_MODELS, LOCAL_VOICE_RELEASE_URL } from '@/services/tts/local/catalog';
import { validateKLibRequest } from '@/utils/klibServer';

// KLib Reader: passes an offline voice's package through to KLib's web app.
// The packages are GitHub release downloads, which browsers may not fetch
// from another site (no CORS headers); the desktop and phone apps download
// them directly. Only the packages in KLib's voice list are served.
export async function GET(request: NextRequest) {
  const { user, token } = await validateKLibRequest(request);
  if (!user || !token) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 403 });
  }
  const archive = request.nextUrl.searchParams.get('archive');
  const model = LOCAL_VOICE_MODELS.find((m) => m.archive === archive);
  if (!model) {
    return NextResponse.json({ error: 'Unknown voice' }, { status: 404 });
  }
  const upstream = await fetch(`${LOCAL_VOICE_RELEASE_URL}/${model.archive}.tar.bz2`);
  if (!upstream.ok || !upstream.body) {
    return NextResponse.json({ error: 'Voice download failed' }, { status: 502 });
  }
  return new Response(upstream.body, {
    headers: {
      'Content-Type': 'application/x-bzip2',
      'Content-Length': upstream.headers.get('content-length') ?? String(model.archiveBytes),
      'Cache-Control': 'private, max-age=0',
    },
  });
}
