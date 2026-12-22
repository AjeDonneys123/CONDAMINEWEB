import React, { useEffect, useRef, useState } from 'react';
import './ReconstructedCopyViewer.css';

export function normalizeCopyRotation(value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return 0;
    const snapped = (Math.round(parsed / 90) * 90) % 360;
    return snapped < 0 ? snapped + 360 : snapped;
}

export function formatCopyRotation(value) {
    const angle = normalizeCopyRotation(value);
    if (angle === 270) return '-90°';
    if (angle === 90) return '+90°';
    if (angle === 180) return '180°';
    return '0°';
}

function CopyPageFrame({ url, alt, layout, rotation, openInNewTab = false }) {
    const imgRef = useRef(null);
    const [dims, setDims] = useState(null);
    const angle = normalizeCopyRotation(rotation);
    const isQuarterTurn = angle === 90 || angle === 270;
    const isHorizontal = layout === 'horizontal';

    useEffect(() => {
        const node = imgRef.current;
        if (node && node.complete && node.naturalWidth > 0 && node.naturalHeight > 0) {
            setDims({ w: node.naturalWidth, h: node.naturalHeight });
        } else {
            setDims(null);
        }
    }, [url]);

    const naturalW = dims?.w || 3;
    const naturalH = dims?.h || 4;

    const frameStyle = isQuarterTurn
        ? { aspectRatio: `${naturalH} / ${naturalW}` }
        : undefined;

    const imgStyle = isQuarterTurn
        ? {
            position: 'absolute',
            top: '50%',
            left: '50%',
            width: `${(naturalW / naturalH) * 100}%`,
            height: `${(naturalH / naturalW) * 100}%`,
            maxWidth: 'none',
            maxHeight: 'none',
            transform: `translate(-50%, -50%) rotate(${angle}deg)`,
            transformOrigin: 'center center',
            objectFit: 'contain'
        }
        : (angle === 180 ? { transform: 'rotate(180deg)' } : undefined);

    const imgEl = (
        <img
            ref={imgRef}
            src={url}
            alt={alt}
            style={imgStyle}
            draggable={false}
            onLoad={(event) => {
                const w = event.currentTarget.naturalWidth;
                const h = event.currentTarget.naturalHeight;
                if (w > 0 && h > 0) setDims({ w, h });
            }}
        />
    );

    const frameClass = `scan-copy-frame ${isQuarterTurn ? 'is-rotated-90' : ''} ${isHorizontal ? 'is-horizontal' : 'is-vertical'}`;

    if (openInNewTab) {
        return (
            <a href={url} target="_blank" rel="noreferrer" className={frameClass} style={frameStyle}>
                {imgEl}
            </a>
        );
    }

    return (
        <div className={frameClass} style={frameStyle}>
            {imgEl}
        </div>
    );
}

export default function ReconstructedCopyViewer({
    urls = [],
    label = 'Copie',
    layout = 'vertical',
    rotation = 0,
    openInNewTab = false,
    className = ''
}) {
    const safeUrls = (Array.isArray(urls) ? urls : []).filter(Boolean);
    const isHorizontal = layout === 'horizontal';
    return (
        <div className={`scan-reconstructed-copy ${isHorizontal ? 'is-horizontal' : 'is-vertical'} ${className}`.trim()}>
            {safeUrls.map((url, index) => (
                <CopyPageFrame
                    key={`${url}-${index}`}
                    url={url}
                    alt={`${label} — partie ${index + 1}`}
                    layout={layout}
                    rotation={rotation}
                    openInNewTab={openInNewTab}
                />
            ))}
        </div>
    );
}
