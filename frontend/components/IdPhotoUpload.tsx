'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Cropper, { type Area } from 'react-easy-crop';
import { Camera, Upload, X, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import {
  ID_PHOTO_CLIENT_OUTPUT_SIZE,
  ID_PHOTO_HEIC_MESSAGE,
  ID_PHOTO_LOW_RES_HINT,
  ID_PHOTO_TOO_SMALL_HINT,
  ID_PHOTO_TOO_SMALL_MESSAGE,
  ID_PHOTO_WHITE_BG_HINT,
  idPhotoMaxZoom,
  isPhotoLowResolution,
  isPhotoTooSmall,
  type IdPhotoClientFlow,
} from '@/lib/id-photo';
import {
  cameraFailureMessage,
  cameraFailureReason,
  requestIdPhotoCameraStream,
} from '@/lib/id-photo-camera';
import {
  ID_PHOTO_CROP_MAX_ZOOM,
  NO_FACE_CROP_TIP,
  resolveInitialIdPhotoCrop,
  type PixelBox,
} from '@/lib/id-photo-face-crop';
import { detectPrimaryFace } from '@/lib/id-photo-face-detect';
import { getCanvas2dContext, installCanvasWillReadFrequently } from '@/lib/id-photo-canvas';
import { reportIdPhotoClientFailure } from '@/lib/id-photo-telemetry';

type Mode = 'select' | 'camera' | 'preparing' | 'crop' | 'preview-processed';

interface IdPhotoUploadProps {
  onPhotoProcessed: (photoDataUrl: string | null) => void | Promise<void>;
  currentPhoto?: string | null;
  accentColor?: string;
  required?: boolean;
  flow: IdPhotoClientFlow;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not load image'));
    image.src = src;
  });
}

/**
 * Check HEIC/HEIF via magic bytes (most reliable), MIME type, and extension.
 * Magic bytes: offset 4 has 'ftyp', offset 8 has brand (heic, heix, hevc, hevx, etc.)
 */
async function checkHeicMagicBytes(file: File): Promise<boolean> {
  try {
    const slice = file.slice(0, 16);
    const buffer = await slice.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    
    if (bytes.length < 12) return false;
    
    // Check for 'ftyp' box at offset 4
    const ftyp = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
    if (ftyp !== 'ftyp') return false;
    
    // Check brand at offset 8
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    const heicBrands = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1'];
    
    return heicBrands.includes(brand);
  } catch {
    return false;
  }
}

/** Detect if file is HEIC/HEIF based on magic bytes, MIME type, or extension */
async function isHeicFile(file: File): Promise<boolean> {
  // Check magic bytes first (most reliable)
  const hasMagicBytes = await checkHeicMagicBytes(file);
  if (hasMagicBytes) return true;
  
  // Check MIME type
  const mimeType = file.type.toLowerCase();
  if (mimeType === 'image/heic' || mimeType === 'image/heif') {
    return true;
  }
  
  // Check file extension as final fallback
  const fileName = file.name.toLowerCase();
  if (fileName.endsWith('.heic') || fileName.endsWith('.heif')) {
    return true;
  }
  
  return false;
}

/**
 * Detect progressive JPEG by scanning for SOF2 (FF C2) marker.
 * Progressive JPEGs are known to cause issues in iOS Safari with canvas operations.
 */
async function isProgressiveJpeg(file: Blob): Promise<boolean> {
  try {
    // Read first 64KB to scan for markers
    const slice = file.slice(0, 65536);
    const buffer = await slice.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    
    // Check for JPEG SOI (FF D8)
    if (bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) {
      return false;
    }
    
    // Scan for SOF2 (Start Of Frame - Progressive DCT: FF C2)
    for (let i = 2; i < bytes.length - 1; i++) {
      if (bytes[i] === 0xFF && bytes[i + 1] === 0xC2) {
        return true;
      }
    }
    
    return false;
  } catch {
    return false;
  }
}

/**
 * Re-encode JPEG (especially progressive) to baseline JPEG.
 * This fixes Safari canvas issues with progressive JPEGs.
 */
async function reencodeToBaselineJpeg(blob: Blob): Promise<Blob> {
  try {
    // Try createImageBitmap first (more reliable for progressive JPEGs)
    if (typeof createImageBitmap !== 'undefined') {
      const imageBitmap = await createImageBitmap(blob);
      
      const canvas = document.createElement('canvas');
      canvas.width = imageBitmap.width;
      canvas.height = imageBitmap.height;
      
      const ctx = getCanvas2dContext(canvas);
      if (!ctx) throw new Error('No canvas context');
      
      ctx.drawImage(imageBitmap, 0, 0);
      imageBitmap.close();
      
      // Export as baseline JPEG
      return await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Failed to create blob'));
        }, 'image/jpeg', 0.95);
      });
    }
    
    // Fallback to Image element
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await loadImage(objectUrl);
      
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      
      const ctx = getCanvas2dContext(canvas);
      if (!ctx) throw new Error('No canvas context');
      
      ctx.drawImage(img, 0, 0);
      
      return await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Failed to create blob'));
        }, 'image/jpeg', 0.95);
      });
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch (error) {
    console.error('JPEG re-encoding failed:', error);
    throw new Error('Could not re-encode JPEG');
  }
}

/** Convert HEIC/HEIF file to JPEG blob */
async function convertHeicToJpeg(file: File | Blob): Promise<Blob> {
  try {
    // Dynamic import to avoid server-side 'window is not defined' error
    const heic2any = (await import('heic2any')).default;
    
    const result = await heic2any({
      blob: file,
      toType: 'image/jpeg',
      quality: 0.92,
    });
    
    // heic2any can return Blob or Blob[] - handle both cases
    if (Array.isArray(result)) {
      return result[0];
    }
    return result;
  } catch (error) {
    console.error('HEIC conversion failed:', error);
    throw new Error('Could not convert HEIC image');
  }
}

/**
 * Check if canvas is blank/transparent (common issue with progressive JPEGs in Safari)
 */
function isCanvasBlank(canvas: HTMLCanvasElement): boolean {
  const ctx = getCanvas2dContext(canvas);
  if (!ctx) return true;
  
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imageData.data;
  
  // Check first 100 pixels - if all transparent or all same color, likely blank
  let nonZeroCount = 0;
  for (let i = 0; i < Math.min(400, data.length); i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];
    
    if (a > 0 && (r > 0 || g > 0 || b > 0)) {
      nonZeroCount++;
    }
  }
  
  // If less than 10% of sampled pixels have color, consider blank
  return nonZeroCount < 10;
}

function rejectIfTooSmall(
  width: number,
  height: number,
  flow: IdPhotoClientFlow,
  mimeType?: string | null,
): boolean {
  if (!isPhotoTooSmall(width, height)) return false;
  reportIdPhotoClientFailure({
    reason: 'too_small',
    flow,
    width,
    height,
    mimeType: mimeType ?? undefined,
  });
  toast.error(ID_PHOTO_TOO_SMALL_MESSAGE, {
    description: ID_PHOTO_TOO_SMALL_HINT,
    duration: 6000,
  });
  return true;
}

function PhotoCaptureChecklist() {
  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 space-y-2">
      <p className="text-sm font-semibold text-gray-800">Before you take or upload a photo</p>
      <ul className="text-sm text-gray-700 space-y-1 list-disc pl-5">
        <li>Face centered, looking at the camera</li>
        <li>Shoulders up — head and shoulders in frame</li>
        <li>Plain light wall behind you</li>
        <li>Good, even lighting (no harsh shadows)</li>
        <li>No filters or beauty effects</li>
      </ul>
      <p className="text-sm text-gray-600 pt-1">
        <span className="font-medium text-green-700">Good:</span> clear face, light background,
        shoulders visible.{' '}
        <span className="font-medium text-red-700">Avoid:</span> cropped forehead, busy background,
        dim light, group photos.
      </p>
    </div>
  );
}

function IdPhotoSilhouetteGuide() {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
      <svg
        viewBox="0 0 200 200"
        className="h-full w-auto max-h-full drop-shadow"
        aria-hidden
      >
        <ellipse
          cx="100"
          cy="72"
          rx="40"
          ry="50"
          fill="none"
          stroke="white"
          strokeWidth="2.5"
          strokeDasharray="5 4"
          opacity="0.95"
        />
        <path
          d="M38 196 C38 138, 68 122, 100 122 C132 122, 162 138, 162 196"
          fill="none"
          stroke="white"
          strokeWidth="2.5"
          strokeDasharray="5 4"
          opacity="0.95"
        />
      </svg>
    </div>
  );
}

/** Crop to 1:1 JPEG (slightly larger than 600 so the server can normalize). */
async function processCrop(imageSrc: string, pixelCrop: Area): Promise<string> {
  if (isPhotoTooSmall(pixelCrop.width, pixelCrop.height)) {
    throw new Error(ID_PHOTO_TOO_SMALL_MESSAGE);
  }

  const image = await loadImage(imageSrc);
  const cropSide = Math.min(pixelCrop.width, pixelCrop.height);
  const size = Math.min(ID_PHOTO_CLIENT_OUTPUT_SIZE, Math.round(cropSide));

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = getCanvas2dContext(canvas);
  if (!ctx) throw new Error('No canvas context');

  ctx.drawImage(
    image,
    pixelCrop.x,
    pixelCrop.y,
    pixelCrop.width,
    pixelCrop.height,
    0,
    0,
    size,
    size,
  );

  // Check if canvas is blank (progressive JPEG issue in Safari)
  if (isCanvasBlank(canvas)) {
    throw new Error('Canvas is blank - image may not be fully decoded');
  }

  const imageData = ctx.getImageData(0, 0, size, size);
  const data = imageData.data;
  const brightness = 1.12;
  const contrast = 1.08;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = Math.min(255, Math.max(0, ((data[i] - 128) * contrast + 128) * brightness));
    data[i + 1] = Math.min(255, Math.max(0, ((data[i + 1] - 128) * contrast + 128) * brightness));
    data[i + 2] = Math.min(255, Math.max(0, ((data[i + 2] - 128) * contrast + 128) * brightness));
  }
  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/jpeg', 0.88);
}

export function IdPhotoUpload({
  onPhotoProcessed,
  currentPhoto = null,
  accentColor = '#D00008',
  required = false,
  flow,
}: IdPhotoUploadProps) {
  const [mode, setMode] = useState<Mode>('select');
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [originalImageSrc, setOriginalImageSrc] = useState<string | null>(null);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [croppedAreaPixels, setCroppedAreaPixels] = useState<Area | null>(null);
  const [initialCropPixels, setInitialCropPixels] = useState<PixelBox | null>(null);
  const [cropperNonce, setCropperNonce] = useState(0);
  const [showNoFaceTip, setShowNoFaceTip] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [preview, setProcessedPreview] = useState<string | null>(currentPhoto);
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  const [showLowResHint, setShowLowResHint] = useState(false);
  const maxZoom = imageSize ? idPhotoMaxZoom(imageSize.width, imageSize.height) : ID_PHOTO_CROP_MAX_ZOOM;

  const photoFieldId = useId();
  const zoomInputId = `${photoFieldId}-zoom`;
  const fileInputId = `${photoFieldId}-file`;

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const objectUrlRef = useRef<string | null>(null);
  const originalFileRef = useRef<File | null>(null);
  const mimeTypeRef = useRef<string | undefined>(undefined);
  const prepareGenRef = useRef(0);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  useEffect(() => {
    const uninstall = installCanvasWillReadFrequently();
    return () => {
      uninstall();
      stopCamera();
      // Cleanup object URL on unmount
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, [stopCamera]);

  useEffect(() => {
    setProcessedPreview(currentPhoto);
  }, [currentPhoto]);

  useEffect(() => {
    setZoom((current) => Math.min(current, maxZoom));
  }, [maxZoom]);

  // Load image to get dimensions (for crop mode)
  useEffect(() => {
    if (!imageSrc) {
      setImageSize(null);
      return;
    }

    const img = new Image();
    img.onload = () => {
      setImageSize({ width: img.width, height: img.height });
    };
    img.onerror = () => {
      setImageSize(null);
    };
    img.src = imageSrc;
  }, [imageSrc]);

  const reset = () => {
    prepareGenRef.current += 1;
    stopCamera();
    setMode('select');
    setImageSrc(null);
    setOriginalImageSrc(null);
    setCroppedAreaPixels(null);
    setInitialCropPixels(null);
    setShowNoFaceTip(false);
    setImageSize(null);
    setShowLowResHint(false);
    originalFileRef.current = null;
    mimeTypeRef.current = undefined;
    
    // Revoke object URL
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  };

  const enterCropMode = async (imageSource: string) => {
    const gen = ++prepareGenRef.current;
    try {
      const img = await loadImage(imageSource);
      if (gen !== prepareGenRef.current) return;
      if (rejectIfTooSmall(img.width, img.height, flow, mimeTypeRef.current)) {
        reset();
        return;
      }
      toast.dismiss();
      setShowLowResHint(isPhotoLowResolution(img.width, img.height));
      setOriginalImageSrc(imageSource);
      setImageSrc(imageSource);
      setCrop({ x: 0, y: 0 });
      setZoom(1);
      setCroppedAreaPixels(null);
      setInitialCropPixels(null);
      setShowNoFaceTip(false);
      setImageSize({ width: img.width, height: img.height });
      setMode('preparing');

      const face = await detectPrimaryFace(img);
      if (gen !== prepareGenRef.current) return;
      const { crop: initialCrop, usedFace } = resolveInitialIdPhotoCrop(
        img.width,
        img.height,
        face,
      );
      setInitialCropPixels(initialCrop);
      setCroppedAreaPixels(initialCrop);
      setShowNoFaceTip(!usedFace);
      setCropperNonce((n) => n + 1);
      setMode('crop');
    } catch (err) {
      console.error('Could not open cropper:', err);
      reportIdPhotoClientFailure({
        reason: 'load_error',
        flow,
        mimeType: mimeTypeRef.current,
      });
      toast.error('Could not load photo', {
        description: 'Please try another photo.',
        duration: 6000,
      });
      reset();
    }
  };

  const startCamera = async () => {
    try {
      const stream = await requestIdPhotoCameraStream();
      streamRef.current = stream;
      setMode('camera');
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      });
    } catch (error) {
      const reason = cameraFailureReason(error);
      reportIdPhotoClientFailure({ reason, flow });
      toast.error(reason === 'camera_denied' ? 'Camera blocked' : 'Camera unavailable', {
        description: cameraFailureMessage(reason),
        duration: 6000,
      });
    }
  };

  const capturePhoto = async () => {
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 720;
    canvas.height = video.videoHeight || 720;
    const ctx = getCanvas2dContext(canvas);
    if (!ctx) return;
    ctx.drawImage(video, 0, 0);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    stopCamera();
    originalFileRef.current = null;
    mimeTypeRef.current = 'image/jpeg';
    await enterCropMode(dataUrl);
  };

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    
    // Store original file for potential retry
    originalFileRef.current = file;
    
    // Check if it's an image file
    const isImage = file.type.startsWith('image/');
    const isPotentialHeic = await isHeicFile(file);
    mimeTypeRef.current = file.type || (isPotentialHeic ? 'image/heic' : undefined);
    
    if (!isImage && !isPotentialHeic) {
      toast.error('Invalid file type', {
        description: 'Please choose a photo file.',
        duration: 5000,
      });
      return;
    }
    
    let blobToUse: Blob = file;
    const needsHeicConversion = isPotentialHeic;
    
    // Convert HEIC/HEIF to JPEG before creating object URL
    if (needsHeicConversion) {
      const convertToastId = toast.loading('Converting photo...', {
        description: 'Processing HEIC image format',
      });
      
      try {
        blobToUse = await convertHeicToJpeg(file);
        toast.success('Photo converted', { id: convertToastId, duration: 2000 });
      } catch (error) {
        console.error('HEIC conversion error:', error);
        toast.error('Conversion failed', {
          id: convertToastId,
          description: 'Trying the original file in case this browser can open HEIC…',
          duration: 4000,
        });
        blobToUse = file;
      }
    }
    
    // Check if it's a progressive JPEG and re-encode to baseline if needed
    const isJpeg = file.type === 'image/jpeg' || file.type === 'image/jpg' || 
                   file.name.toLowerCase().endsWith('.jpg') || file.name.toLowerCase().endsWith('.jpeg');
    
    if (isJpeg && !needsHeicConversion) {
      const isProgressive = await isProgressiveJpeg(blobToUse);
      if (isProgressive) {
        const reencodeToastId = toast.loading('Processing photo...', {
          description: 'Optimizing progressive JPEG for compatibility',
        });
        
        try {
          blobToUse = await reencodeToBaselineJpeg(blobToUse);
          toast.success('Photo optimized', { id: reencodeToastId, duration: 2000 });
        } catch (error) {
          console.error('JPEG re-encoding failed:', error);
          toast.dismiss(reencodeToastId);
        }
      }
    }
    
    // Revoke previous object URL if any
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
    }
    
    // Create object URL
    const objectUrl = URL.createObjectURL(blobToUse);
    objectUrlRef.current = objectUrl;
    
    // Test if the image loads
    const testImg = new Image();
    testImg.onload = async () => {
      await enterCropMode(objectUrl);
    };
    testImg.onerror = async () => {
      // Image load failed - try recovery
      if (needsHeicConversion) {
        reportIdPhotoClientFailure({
          reason: 'heic_decode',
          flow,
          mimeType: mimeTypeRef.current || 'image/heic',
        });
        toast.error('Cannot open HEIC photo', {
          description: ID_PHOTO_HEIC_MESSAGE,
          duration: 8000,
        });
        URL.revokeObjectURL(objectUrl);
        objectUrlRef.current = null;
      } else if (isJpeg) {
        const fallbackToastId = toast.loading('Retrying with image optimization...', {
          description: 'First attempt failed, trying alternate encoding',
        });
        
        try {
          const reencodedBlob = await reencodeToBaselineJpeg(file);
          URL.revokeObjectURL(objectUrl);
          const newObjectUrl = URL.createObjectURL(reencodedBlob);
          objectUrlRef.current = newObjectUrl;
          
          toast.success('Photo loaded', { id: fallbackToastId, duration: 2000 });
          await enterCropMode(newObjectUrl);
        } catch (reencodeError) {
          console.error('Fallback JPEG re-encoding failed:', reencodeError);
          reportIdPhotoClientFailure({
            reason: 'decode',
            flow,
            mimeType: mimeTypeRef.current || 'image/jpeg',
          });
          toast.error('Image load failed', {
            id: fallbackToastId,
            description: 'Could not load this image. Please try taking a new photo or use a different file.',
            duration: 6000,
          });
          URL.revokeObjectURL(objectUrl);
          objectUrlRef.current = null;
        }
      } else {
        const fallbackToastId = toast.loading('Retrying with format conversion...', {
          description: 'First attempt failed, trying alternate method',
        });
        
        try {
          const convertedBlob = await convertHeicToJpeg(file);
          URL.revokeObjectURL(objectUrl);
          const newObjectUrl = URL.createObjectURL(convertedBlob);
          objectUrlRef.current = newObjectUrl;
          
          toast.success('Photo loaded', { id: fallbackToastId, duration: 2000 });
          await enterCropMode(newObjectUrl);
        } catch (conversionError) {
          console.error('Fallback conversion failed:', conversionError);
          const looksHeic = await isHeicFile(file);
          reportIdPhotoClientFailure({
            reason: looksHeic ? 'heic_decode' : 'decode',
            flow,
            mimeType: mimeTypeRef.current,
          });
          toast.error(looksHeic ? 'Cannot open HEIC photo' : 'Image load failed', {
            id: fallbackToastId,
            description: looksHeic
              ? ID_PHOTO_HEIC_MESSAGE
              : 'Could not load this image. Please try taking a new photo or use a different file.',
            duration: 8000,
          });
          URL.revokeObjectURL(objectUrl);
          objectUrlRef.current = null;
        }
      }
    };
    testImg.src = objectUrl;
  };

  const openAdjust = () => {
    if (!originalImageSrc) return;
    void enterCropMode(originalImageSrc);
  };

  const applyCrop = async () => {
    if (!imageSrc) return;
    
    setIsProcessing(true);
    let dataUrl: string | undefined;
    try {
      let cropArea = croppedAreaPixels;
      
      // If onCropComplete never fired, calculate default centered crop
      if (!cropArea && imageSize) {
        const minDimension = Math.min(imageSize.width, imageSize.height);
        const x = (imageSize.width - minDimension) / 2;
        const y = (imageSize.height - minDimension) / 2;
        cropArea = {
          x,
          y,
          width: minDimension,
          height: minDimension,
        };
        toast.info('Using centered crop', {
          description: 'Crop area auto-detected. Photo will be centered and cropped to square.',
          duration: 4000,
        });
      } else if (!cropArea) {
        const image = await loadImage(imageSrc);
        const minDimension = Math.min(image.width, image.height);
        const x = (image.width - minDimension) / 2;
        const y = (image.height - minDimension) / 2;
        cropArea = {
          x,
          y,
          width: minDimension,
          height: minDimension,
        };
        toast.info('Using centered crop', {
          description: 'Crop area auto-detected. Photo will be centered and cropped to square.',
          duration: 4000,
        });
      }
      
      try {
        dataUrl = await processCrop(imageSrc, cropArea);
      } catch (cropError: unknown) {
        const cropMessage = cropError instanceof Error ? cropError.message : '';
        // If canvas is blank, retry with re-encoded image
        if (cropMessage.includes('blank') && originalFileRef.current) {
          const retryToastId = toast.loading('Retrying with optimized image...', {
            description: 'Canvas issue detected, re-encoding image',
          });
          
          try {
            const reencodedBlob = await reencodeToBaselineJpeg(originalFileRef.current);
            
            if (objectUrlRef.current) {
              URL.revokeObjectURL(objectUrlRef.current);
            }
            const newObjectUrl = URL.createObjectURL(reencodedBlob);
            objectUrlRef.current = newObjectUrl;
            
            setImageSrc(newObjectUrl);
            setOriginalImageSrc(newObjectUrl);
            
            await new Promise(resolve => setTimeout(resolve, 500));
            
            dataUrl = await processCrop(newObjectUrl, cropArea);
            toast.success('Photo processed', { id: retryToastId, duration: 2000 });
          } catch (retryError) {
            console.error('Retry with re-encoding failed:', retryError);
            toast.error('Processing failed', {
              id: retryToastId,
              description: 'Could not process this image. Please try taking a new photo.',
              duration: 6000,
            });
            throw retryError;
          }
        } else {
          throw cropError;
        }
      }

      if (!dataUrl) {
        throw new Error('Could not process the photo');
      }
      
      setProcessedPreview(dataUrl);
      setMode('preview-processed');
      setImageSrc(null);
    } catch (err) {
      console.error('Photo processing failed:', err);
      const message = err instanceof Error ? err.message : '';
      if (message.includes('too small')) {
        reportIdPhotoClientFailure({
          reason: 'too_small',
          flow,
          width: croppedAreaPixels?.width,
          height: croppedAreaPixels?.height,
          mimeType: mimeTypeRef.current,
        });
        toast.error(ID_PHOTO_TOO_SMALL_MESSAGE, {
          description: 'Zoom out so more of the photo is in the square, or use a clearer photo.',
          duration: 6000,
        });
        setIsProcessing(false);
        return;
      }
      reportIdPhotoClientFailure({
        reason: 'decode',
        flow,
        mimeType: mimeTypeRef.current,
      });
      toast.error('Photo processing failed', { 
        description: 'Could not process the photo. Please try another photo.', 
        duration: 6000 
      });
      reset();
      return;
    } finally {
      setIsProcessing(false);
    }

    if (!dataUrl) return;
    const persistResult = onPhotoProcessed(dataUrl);
    if (persistResult && typeof persistResult.then === 'function') {
      setIsSaving(true);
      try {
        await persistResult;
      } catch {
        // Caller owns save-error UI (toast). Keep the cropped preview so admin can retry.
      } finally {
        setIsSaving(false);
      }
    }
  };

  const clearPhoto = () => {
    setProcessedPreview(null);
    onPhotoProcessed(null);
    setOriginalImageSrc(null);
    // Keep object URL for potential re-use, but clear the processed photo
  };

  if (mode === 'camera') {
    return (
      <div className="space-y-4">
        <div className="relative w-full max-w-sm mx-auto aspect-square bg-black rounded-xl overflow-hidden">
          <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
          <IdPhotoSilhouetteGuide />
        </div>
        <p className="text-base text-gray-600 text-center">
          Align your face in the oval, shoulders visible. Use a plain light wall and even lighting.
        </p>
        <div className="flex gap-3">
          <Button type="button" variant="outline" className="flex-1 h-12" onClick={reset}>
            <X className="w-4 h-4" />
            Cancel
          </Button>
          <Button
            type="button"
            className="flex-1 h-12 text-white"
            style={{ backgroundColor: accentColor }}
            onClick={capturePhoto}
          >
            <Camera className="w-4 h-4" />
            Capture
          </Button>
        </div>
      </div>
    );
  }

  if (mode === 'preparing' && imageSrc) {
    return (
      <div className="space-y-4">
        <div className="relative w-full max-w-sm mx-auto aspect-square bg-gray-900 rounded-xl overflow-hidden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={imageSrc} alt="" className="h-full w-full object-contain opacity-60" />
          <div className="absolute inset-0 flex items-center justify-center">
            <p className="rounded-full bg-black/60 px-4 py-2 text-base text-white">Finding your face…</p>
          </div>
        </div>
        <Button type="button" variant="outline" className="w-full h-12" onClick={reset}>
          <X className="w-4 h-4" />
          Cancel
        </Button>
      </div>
    );
  }

  if (mode === 'crop' && imageSrc) {
    return (
      <div className="space-y-4">
        <div
          className="relative w-full max-w-sm mx-auto bg-gray-900 rounded-xl overflow-hidden"
          style={{ maxHeight: '55vh', minHeight: '260px', aspectRatio: '1 / 1' }}
        >
          <Cropper
            key={cropperNonce}
            image={imageSrc}
            crop={crop}
            zoom={zoom}
            aspect={1}
            objectFit="contain"
            minZoom={1}
            maxZoom={maxZoom}
            initialCroppedAreaPixels={initialCropPixels ?? undefined}
            onCropChange={setCrop}
            onZoomChange={(next) => setZoom(Math.min(maxZoom, next))}
            onCropComplete={(_, area) => setCroppedAreaPixels(area)}
          />
          <IdPhotoSilhouetteGuide />
        </div>
        <div>
          <Label htmlFor={zoomInputId} className="text-base font-medium">
            Zoom
          </Label>
          <input
            id={zoomInputId}
            name="idPhotoZoom"
            form=""
            type="range"
            min={1}
            max={maxZoom}
            step={0.1}
            value={Math.min(zoom, maxZoom)}
            onChange={(e) => setZoom(Math.min(maxZoom, Number(e.target.value)))}
            className="w-full mt-1"
          />
        </div>
        {(showLowResHint ||
          (croppedAreaPixels &&
            isPhotoLowResolution(croppedAreaPixels.width, croppedAreaPixels.height))) && (
          <p
            className="text-base text-center text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2"
            role="status"
          >
            {ID_PHOTO_LOW_RES_HINT}
          </p>
        )}
        {showNoFaceTip && (
          <p
            className="text-base text-center text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2"
            role="status"
          >
            {NO_FACE_CROP_TIP}
          </p>
        )}
        <p className="text-base text-gray-600 text-center">
          Drag and zoom so your face sits in the oval and shoulders are visible, then confirm.
        </p>
        <p className="text-base text-gray-600 text-center">{ID_PHOTO_WHITE_BG_HINT}</p>
        <div className="flex gap-3">
          <Button 
            type="button" 
            variant="outline" 
            className="flex-1 h-12" 
            onClick={() => {
              if (preview) {
                setMode('preview-processed');
                setImageSrc(null);
                return;
              }
              reset();
            }} 
            disabled={isProcessing}
          >
            <X className="w-4 h-4" />
            Cancel
          </Button>
          <Button
            type="button"
            className="flex-1 h-12 text-white"
            style={{ backgroundColor: accentColor }}
            onClick={applyCrop}
            disabled={isProcessing}
          >
            {isProcessing ? (
              'Processing…'
            ) : (
              <>
                <Check className="w-4 h-4" />
                Use this photo
              </>
            )}
          </Button>
        </div>
      </div>
    );
  }

  if (mode === 'preview-processed' && preview) {
    return (
      <div className="space-y-4">
        <Label className="text-lg md:text-xl font-semibold text-gray-900">
          ID Photo{' '}
          {required ? (
            <span className="text-[#D00008]">*</span>
          ) : (
            <span className="text-gray-500 font-normal text-base">(optional)</span>
          )}
        </Label>

        <div className="relative w-32 h-32 mx-auto">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={preview}
            alt="ID photo preview"
            className="w-full h-full object-cover object-top rounded-xl border-2"
            style={{ borderColor: accentColor }}
          />
          <button
            type="button"
            onClick={clearPhoto}
            disabled={isSaving}
            className="absolute -top-2 -right-2 min-h-12 min-w-12 bg-red-500 text-white rounded-full flex items-center justify-center hover:bg-red-600 disabled:opacity-50 disabled:pointer-events-none"
            aria-label={required ? 'Retake photo' : 'Remove photo'}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {isSaving ? (
          <p
            role="status"
            className="text-base text-center text-purple-900 bg-purple-50 border border-purple-200 rounded-lg px-3 py-2"
          >
            Saving photo… may take ~15s
          </p>
        ) : (
          <p className="text-base text-gray-600 text-center">
            Photo ready. Tap Adjust to crop/zoom, or tap Save when ready.
          </p>
        )}

        <Button
          type="button"
          variant="outline"
          className="w-full h-12 text-base font-semibold"
          style={{ borderColor: `${accentColor}40`, color: accentColor }}
          onClick={openAdjust}
          disabled={isSaving}
        >
          Adjust photo
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Label className="text-lg md:text-xl font-semibold text-gray-900">
        ID Photo{' '}
        {required ? (
          <span className="text-[#D00008]">*</span>
        ) : (
          <span className="text-gray-500 font-normal text-base">(optional)</span>
        )}
      </Label>

      {preview && (
        <div className="relative w-32 h-32 mx-auto">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={preview}
            alt="ID photo preview"
            className="w-full h-full object-cover object-top rounded-xl border-2"
            style={{ borderColor: accentColor }}
          />
          <button
            type="button"
            onClick={clearPhoto}
            className="absolute -top-2 -right-2 min-h-12 min-w-12 bg-red-500 text-white rounded-full flex items-center justify-center hover:bg-red-600"
            aria-label={required ? 'Retake photo' : 'Remove photo'}
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      )}

      {flow !== 'signup' && <PhotoCaptureChecklist />}

      {flow !== 'signup' && (
        <p className="text-base text-gray-600">
          {required
            ? 'A face photo is required for the ID database and your Community ID card.'
            : 'Take or upload a face photo for your Community ID.'}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Button
          type="button"
          variant="outline"
          className="h-24 flex-col gap-2"
          style={{ borderColor: `${accentColor}40` }}
          onClick={startCamera}
        >
          <Camera className="w-8 h-8" style={{ color: accentColor }} />
          <span className="text-base font-semibold">Take photo</span>
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-24 flex-col gap-2"
          style={{ borderColor: `${accentColor}40` }}
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload className="w-8 h-8" style={{ color: accentColor }} />
          <span className="text-base font-semibold">Choose photo</span>
        </Button>
      </div>

      <label htmlFor={fileInputId} className="sr-only">
        Upload ID photo
      </label>
      <input
        id={fileInputId}
        name="idPhotoFile"
        form=""
        ref={fileInputRef}
        type="file"
        accept="image/*,.heic,.heif,image/heic,image/heif"
        onChange={handleFile}
        className="hidden"
      />
    </div>
  );
}
