import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import getMongoClient from '../../../lib/mongodb';

export const runtime = 'nodejs';

const MAX_PHOTOS = 6;
const MAX_TOTAL_PHOTO_BYTES = 12 * 1024 * 1024;
const CODE_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function createCode() {
  const bytes = randomBytes(10);
  return Array.from(bytes, (byte) => CODE_CHARS[byte % CODE_CHARS.length]).join('');
}

function validate(payload) {
  if (!payload || typeof payload !== 'object') return 'Surprise details are required.';
  if (typeof payload.n !== 'string' || !payload.n.trim() || payload.n.length > 40) return 'Enter a name up to 40 characters.';
  if (typeof payload.w !== 'string' || !payload.w.trim() || payload.w.length > 600) return 'Enter a birthday wish up to 600 characters.';
  if (typeof payload.f !== 'string' || !payload.f.trim() || payload.f.length > 600) return 'Enter a future message up to 600 characters.';
  if (typeof payload.s !== 'string' || !/^[1-9]\d{7,14}$/.test(payload.s)) return 'Enter a valid WhatsApp number.';
  if (typeof payload.sn !== 'string' || payload.sn.length > 40) return 'Sender name must be 40 characters or less.';
  if (!Array.isArray(payload.p) || payload.p.length > MAX_PHOTOS) return 'Choose up to 6 photos.';
  let totalBytes = 0;
  for (const photo of payload.p) {
    if (typeof photo !== 'string' || !/^[A-Za-z0-9_-]*$/.test(photo)) return 'A photo could not be processed.';
    totalBytes += photo.length;
  }
  if (totalBytes > MAX_TOTAL_PHOTO_BYTES) return 'The combined photo size must be under 12 MB.';
  return null;
}

export async function POST(request) {
  let payload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }

  const error = validate(payload);
  if (error) return NextResponse.json({ error }, { status: 400 });

  try {
    const client = await getMongoClient();
    const collection = client.db(process.env.MONGODB_DB || 'birthday_surprise').collection('surprises');
    await collection.createIndex({ short_code: 1 }, { unique: true });
    const code = createCode();
    await collection.insertOne({
      short_code: code,
      payload: { ...payload, n: payload.n.trim(), w: payload.w.trim(), f: payload.f.trim(), sn: payload.sn.trim() },
      created_at: new Date(),
    });
    return NextResponse.json({ code }, { status: 201 });
  } catch (error) {
    console.error('Could not save birthday surprise:', error);
    if (error?.code === 8000 || error?.codeName === 'AtlasError') {
      return NextResponse.json({ error: 'MongoDB rejected the database login. Check the username and password for your Atlas Database Access user.' }, { status: 503 });
    }
    return NextResponse.json({ error: 'Could not save the surprise to MongoDB. Check the server log for the database error and try again.' }, { status: 500 });
  }
}
