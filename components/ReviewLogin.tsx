'use client';

import React from 'react';
import AuthForm from '@/components/AuthForm';

export default function ReviewLogin({ posting = false }: { posting?: boolean }) {
  return <section className="mx-auto max-w-md space-y-5">
    <h1>お客様のレビュー</h1>
    <p>{posting ? 'レビューを投稿するには、購入時のアカウントでログインしてください。' : 'レビューを読むにはログインしてください。'}</p>
    <AuthForm reviewReturnPath={posting ? '/reviews/new' : '/reviews'} />
  </section>;
}
