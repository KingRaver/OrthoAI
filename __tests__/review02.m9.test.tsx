// REVIEW_02 R02-M9: the error pages. That a thrown render error actually reaches them was checked in a
// browser (recorded in the plan). Cancel stopping the model request is F20d (review01.streaming.test.ts).

import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ErrorPage from '@/app/error';
import NotFound from '@/app/not-found';

describe('R02-M9: error pages', () => {
  it('says the page failed and offers to try again', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const retry = vi.fn();
    render(<ErrorPage error={new Error('boom')} retry={retry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('This page could not be shown');
    // The thrown message can hold patient text, so it is not put on screen.
    expect(screen.queryByText(/boom/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledOnce();
    cleanup();
  });

  it('has a page for an address that does not exist', () => {
    render(<NotFound />);
    expect(screen.getByRole('link', { name: 'Back to Chat' })).toHaveAttribute('href', '/');
    cleanup();
  });
});
