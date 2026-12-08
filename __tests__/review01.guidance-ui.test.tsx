import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import GuidanceReview from '@/app/lessons/GuidanceReview';

afterEach(() => vi.unstubAllGlobals());

it('saves only the checked cached sentence with the reviewed revision', async () => {
  const article = {
    id: 'public-article',
    title: 'Synthetic documentation article',
    url: 'https://example.test/article',
    revision: 'article-revision',
    sentences: ['Document the measurements in degrees.', 'The earlier visit described one specific person.'],
    approved: [],
  };
  const fetchMock = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ articles: [article] }))
    .mockResolvedValueOnce(Response.json({ article: { ...article, approved: [0] } }));
  vi.stubGlobal('fetch', fetchMock);
  const onSaved = vi.fn();
  render(<GuidanceReview onSaved={onSaved} />);
  fireEvent.click(screen.getByText('Approved guidance'));
  fireEvent.change(screen.getByPlaceholderText('Article title or ID'), { target: { value: article.id } });
  fireEvent.click(screen.getByRole('button', { name: 'Search cached evidence' }));
  fireEvent.click(await screen.findByRole('button', { name: article.title }));
  expect(screen.getByRole('link', { name: 'Open full citation' })).toHaveAttribute('href', article.url);
  fireEvent.click(screen.getByLabelText(article.sentences[0]));
  fireEvent.click(screen.getByRole('button', { name: 'Save guidance selection' }));
  expect(await screen.findByText('Approved guidance saved.')).toBeInTheDocument();
  expect(fetchMock).toHaveBeenLastCalledWith('/api/lessons/guidance', expect.objectContaining({
    method: 'POST',
    body: JSON.stringify({ id: article.id, revision: article.revision, selected: [0] }),
  }));
  expect(onSaved).toHaveBeenCalledOnce();
});
