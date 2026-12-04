import { MongoClient } from 'mongodb';

let clientPromise;

export default function getMongoClient() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('Set MONGODB_URI in the environment before using the database API.');

  if (process.env.NODE_ENV === 'development') {
    if (!globalThis._mongoClientPromise) globalThis._mongoClientPromise = new MongoClient(uri).connect();
    return globalThis._mongoClientPromise;
  }

  if (!clientPromise) clientPromise = new MongoClient(uri).connect();
  return clientPromise;
}
