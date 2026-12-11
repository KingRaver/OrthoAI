'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';

// Cornerstone only runs in the browser.
const DicomViewer = dynamic(() => import('./DicomViewer'), { ssr: false });

/** Opens a DICOM file from this computer. The file stays in the browser: nothing is uploaded or saved. */
export default function DicomPanel() {
  // `opened` changes with every choice, so each file gets a fresh viewer.
  const [file, setFile] = useState<{ name: string; data: ArrayBuffer; opened: number } | null>(null);

  return (
    <div className="mt-4 border-t border-slate-200 pt-4">
      <label className="block text-xs font-semibold text-slate-700">
        View a DICOM file
        <input
          type="file"
          accept=".dcm,application/dicom"
          className="mt-2 block w-full text-xs"
          onChange={async event => {
            const chosen = event.target.files?.[0];
            if (!chosen) return;
            const data = await chosen.arrayBuffer();
            setFile(current => ({ name: chosen.name, data, opened: (current?.opened ?? 0) + 1 }));
          }}
        />
      </label>
      <p className="mt-1 text-[11px] text-slate-500">
        Uncompressed grayscale images. The file is shown here only and is not saved.
      </p>
      {file && (
        <DicomViewer key={file.opened} studyId={file.name} imageSrc={file.data} className="mt-3 overflow-hidden rounded-lg" />
      )}
    </div>
  );
}
