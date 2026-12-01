import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const { uploadMemberPhotoAsIs, uploadMemberPhoto, toastSuccess, toastError } = vi.hoisted(() => ({
  uploadMemberPhotoAsIs: vi.fn(),
  uploadMemberPhoto: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@/services/members.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/members.service')>();
  return { ...actual, membersService: { uploadMemberPhotoAsIs, uploadMemberPhoto } };
});

vi.mock('sonner', () => ({ toast: { success: toastSuccess, error: toastError } }));

import { REPLACE_PHOTO_AS_IS_LABEL, ReplacePhotoAsIs } from './ReplacePhotoAsIs';

const member = { id: 'member-1', communityId: 'CEB-ME1801', firstName: 'Juan', lastName: 'Dela Cruz', nickname: 'Jun' };

function pick(file: File) {
  fireEvent.change(screen.getByTestId('replace-photo-as-is-input'), { target: { files: [file] } });
}

function jpeg(name = 'CEB-ME1801.jpg', size = 1000, type = 'image/jpeg') {
  return new File([new Uint8Array(size)], name, { type });
}

describe('ReplacePhotoAsIs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    uploadMemberPhotoAsIs.mockResolvedValue({ photoUrl: 'https://cdn.example/new.jpg', width: 501, height: 600 });
    URL.createObjectURL = vi.fn(() => 'blob:preview-1');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => vi.restoreAllMocks());

  it('shows the exact label and opens a JPEG/PNG/WebP file picker', () => {
    render(<ReplacePhotoAsIs member={member} onReplaced={vi.fn()} />);
    const input = screen.getByTestId('replace-photo-as-is-input') as HTMLInputElement;
    const click = vi.spyOn(input, 'click');
    fireEvent.click(screen.getByRole('button', { name: REPLACE_PHOTO_AS_IS_LABEL }));
    expect(REPLACE_PHOTO_AS_IS_LABEL).toBe('Replace photo as-is (already edited)');
    expect(click).toHaveBeenCalled();
    expect(input.accept).toBe('image/jpeg,image/png,image/webp');
  });

  it('previews at the real aspect with the member name and ID, and waits for Confirm', () => {
    render(<ReplacePhotoAsIs member={member} onReplaced={vi.fn()} />);
    pick(jpeg());
    const img = screen.getByAltText('New ID photo for Jun Dela Cruz');
    expect(img).toHaveAttribute('src', 'blob:preview-1');
    expect(img.className).toContain('object-contain');
    expect(img.className).not.toMatch(/aspect-square|object-cover/);
    expect(screen.getByText('(CEB-ME1801)')).toBeInTheDocument();
    expect(screen.getByText('Jun Dela Cruz')).toBeInTheDocument();

    Object.defineProperty(img, 'naturalWidth', { value: 501 });
    Object.defineProperty(img, 'naturalHeight', { value: 600 });
    fireEvent.load(img);
    expect(screen.getByText(/501 × 600/)).toBeInTheDocument();

    expect(uploadMemberPhotoAsIs).not.toHaveBeenCalled();
  });

  it('Cancel returns without saving', () => {
    const onReplaced = vi.fn();
    render(<ReplacePhotoAsIs member={member} onReplaced={onReplaced} />);
    pick(jpeg());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: REPLACE_PHOTO_AS_IS_LABEL })).toBeInTheDocument();
    expect(uploadMemberPhotoAsIs).not.toHaveBeenCalled();
    expect(onReplaced).not.toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview-1');
  });

  it('Confirm uploads the untouched file via the as-is service (never the cropper upload)', async () => {
    const onReplaced = vi.fn();
    render(<ReplacePhotoAsIs member={member} onReplaced={onReplaced} />);
    const file = jpeg('edited.png', 2000, 'image/png');
    pick(file);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(onReplaced).toHaveBeenCalledWith({
      photoUrl: 'https://cdn.example/new.jpg',
      width: 501,
      height: 600,
    }));
    expect(uploadMemberPhotoAsIs).toHaveBeenCalledWith('member-1', file, 'edited.png');
    expect(uploadMemberPhoto).not.toHaveBeenCalled();
    expect(toastSuccess).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: REPLACE_PHOTO_AS_IS_LABEL })).toBeInTheDocument();
  });

  it('rejects a file over 8 MB or of the wrong type before previewing', () => {
    render(<ReplacePhotoAsIs member={member} onReplaced={vi.fn()} />);
    pick(jpeg('huge.jpg', 8 * 1024 * 1024 + 1));
    expect(screen.getByRole('alert')).toHaveTextContent('Photo is too large (max 8 MB).');
    pick(jpeg('anim.gif', 100, 'image/gif'));
    expect(screen.getByRole('alert')).toHaveTextContent('Photo must be a JPEG, PNG, or WebP image.');
    expect(screen.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
  });

  it('on failure shows the error, keeps the preview for retry, and does not report success', async () => {
    uploadMemberPhotoAsIs.mockRejectedValueOnce(new Error('Photo must be a JPEG, PNG, or WebP image.'));
    const onReplaced = vi.fn();
    render(<ReplacePhotoAsIs member={member} onReplaced={onReplaced} />);
    pick(jpeg());
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Photo must be a JPEG, PNG, or WebP image.');
    expect(toastError).toHaveBeenCalledWith('Could not save photo', expect.anything());
    expect(onReplaced).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled();
  });

  it('is disabled while another photo save is running', () => {
    render(<ReplacePhotoAsIs member={member} disabled onReplaced={vi.fn()} />);
    expect(screen.getByRole('button', { name: REPLACE_PHOTO_AS_IS_LABEL })).toBeDisabled();
  });
});
