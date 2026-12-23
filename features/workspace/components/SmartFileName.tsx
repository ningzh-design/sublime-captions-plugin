import React, { useRef, useState, useEffect, useLayoutEffect } from 'react';

interface SmartFileNameProps {
  fileName: string;
  className?: string;
  suffix?: React.ReactNode;
}

/**
 * Smart filename display component with:
 * - Auto-detection of available width
 * - Middle truncation (preserves file extension)
 * - Dynamic font sizing based on available space
 * - Single-line enforcement
 */
export const SmartFileName: React.FC<SmartFileNameProps> = ({ fileName, className = '', suffix }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const suffixRef = useRef<HTMLSpanElement>(null);
  const [displayName, setDisplayName] = useState(fileName);
  const [fontSize, setFontSize] = useState<'xl' | 'lg' | 'base'>('xl');

  // Extract extension and base name
  const getFileParts = (name: string) => {
    const extMatch = name.match(/\.[^.]+$/);
    const ext = extMatch ? extMatch[0] : '';
    const baseName = name.slice(0, name.length - ext.length);
    return { baseName, ext };
  };

  // Truncate from middle, preserving extension
  const truncateMiddle = (base: string, extension: string, maxLen: number): string => {
    const fullLength = base.length + extension.length;
    if (fullLength <= maxLen) return base + extension;

    const available = maxLen - extension.length - 3; // 3 for "..."
    if (available <= 0) return '...' + extension;

    const frontLen = Math.ceil(available / 2);
    const backLen = Math.floor(available / 2);

    return base.slice(0, frontLen) + '...' + base.slice(-backLen) + extension;
  };

  // Measure text width using canvas (accurate and performant)
  const measureTextWidth = (text: string, font: string): number => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return 0;
    ctx.font = font;
    return ctx.measureText(text).width;
  };

  // Font size classes and their approximate pixel sizes
  const fontSizes = [
    { class: 'xl' as const, size: '20px' },
    { class: 'lg' as const, size: '18px' },
    { class: 'base' as const, size: '16px' },
  ];

  const calculateDisplay = () => {
    const container = containerRef.current;
    if (!container) return;

    const containerWidth = container.clientWidth;
    if (containerWidth === 0) return;

    let availableWidth = containerWidth;
    // If suffix exists, subtract its width and standard gap (8px/0.5rem to match gap-2)
    if (suffix && suffixRef.current) {
      availableWidth -= suffixRef.current.offsetWidth + 8;
    }

    // Safety check
    if (availableWidth < 50) availableWidth = 50;

    const { baseName, ext } = getFileParts(fileName);
    const style = window.getComputedStyle(container);
    const fontWeight = style.fontWeight || '700';
    const fontFamily = style.fontFamily || 'sans-serif';

    // Try each font size, from largest to smallest
    for (const { class: fontClass, size } of fontSizes) {
      const font = `${fontWeight} ${size} ${fontFamily}`;
      const fullWidth = measureTextWidth(fileName, font);

      if (fullWidth <= availableWidth) {
        // Full name fits at this font size
        setDisplayName(fileName);
        setFontSize(fontClass);
        return;
      }
    }

    // Even smallest font doesn't fit - need to truncate
    const smallestFont = `${fontWeight} ${fontSizes[fontSizes.length - 1].size} ${fontFamily}`;

    // Binary search for optimal truncation length
    let low = ext.length + 3; // Minimum: "..." + extension
    let high = fileName.length;
    let bestLen = low;

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const testName = truncateMiddle(baseName, ext, mid);
      const testWidth = measureTextWidth(testName, smallestFont);

      if (testWidth <= availableWidth) {
        bestLen = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    setDisplayName(truncateMiddle(baseName, ext, bestLen));
    setFontSize('base');
  };

  // Use layout effect for initial calculation (before paint)
  useLayoutEffect(() => {
    calculateDisplay();
  }); // Run on every render to catch suffix size changes

  // Recalculate on resize
  useEffect(() => {
    const handleResize = () => {
      calculateDisplay();
    };

    window.addEventListener('resize', handleResize);

    // Also observe container size changes
    const observer = new ResizeObserver(handleResize);
    if (containerRef.current) {
      observer.observe(containerRef.current);
    }

    return () => {
      window.removeEventListener('resize', handleResize);
      observer.disconnect();
    };
    // Re-subscribe only when the file changes; calculateDisplay reads the latest DOM itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileName]);

  const fontSizeClass = {
    xl: 'text-xl',
    lg: 'text-lg',
    base: 'text-base',
  }[fontSize];

  return (
    <div
      ref={containerRef}
      className={`min-w-0 flex-1 overflow-hidden flex items-baseline ${className}`}
      title={fileName}
    >
      <span className={`block whitespace-nowrap ${fontSizeClass} leading-snug`}>{displayName}</span>
      {suffix && (
        <span ref={suffixRef} className="flex-shrink-0 ml-2">
          {suffix}
        </span>
      )}
    </div>
  );
};
