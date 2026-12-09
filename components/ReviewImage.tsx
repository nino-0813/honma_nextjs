'use client';

import React, { useEffect, useState, type ImgHTMLAttributes } from 'react';
import { supabase } from '@/lib/supabase';

const bucketName = 'review-images';
const storedPrefix = bucketName + '/';
const publicPrefix = '/storage/v1/object/public/' + storedPrefix;

function privatePath(value: string) {
  if (value.startsWith(storedPrefix)) return value.slice(storedPrefix.length);
  try {
    const url = new URL(value);
    if (url.pathname.startsWith(publicPrefix)) return decodeURIComponent(url.pathname.slice(publicPrefix.length));
  } catch {
    // Older reviews may also reference ordinary image URLs.
  }
  return null;
}

export default function ReviewImage({ src, ...props }: ImgHTMLAttributes<HTMLImageElement> & { src: string }) {
  const path = privatePath(src);
  const [download, setDownload] = useState<{ path: string; url: string }>();

  useEffect(() => {
    if (!supabase || !path) return;
    const client = supabase;
    let live = true;
    let objectUrl: string | undefined;
    async function loadPhoto(filePath: string) {
      const { data, error } = await client.storage.from(bucketName).download(filePath);
      if (!live || error || !data) return;
      objectUrl = URL.createObjectURL(data);
      setDownload({ path: filePath, url: objectUrl });
    }
    void loadPhoto(path).catch(() => {});
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path]);

  const imageUrl = path === null ? src : download?.path === path ? download.url : undefined;
  return imageUrl ? <img {...props} src={imageUrl} /> : null;
}
