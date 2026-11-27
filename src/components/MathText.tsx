import { Fragment } from 'react';
import katex from 'katex';

interface MathTextProps {
  latex: string;
  displayMode?: boolean;
  className?: string;
}

export function MathText({ latex, displayMode = false, className = '' }: MathTextProps) {
  try {
    const html = katex.renderToString(latex, {
      throwOnError: false,
      displayMode,
    });
    return <span className={className} dangerouslySetInnerHTML={{ __html: html }} />;
  } catch {
    return <span className={`font-mono ${className}`}>{latex}</span>;
  }
}

/**
 * Safely parses inline $...$ and display $$...$$ math + **bold** tokens in prose
 * without raw HTML injection of arbitrary text.
 */
export function RichMathText({ text, className = '' }: { text: string; className?: string }) {
  const lines = text.split('\n');
  return (
    <div className={`space-y-1.5 ${className}`}>
      {lines.map((line, lineIdx) => {
        if (!line.trim()) return <div key={lineIdx} className="h-1" />;
        const segments = line.split(/(\$\$[^$]+\$\$|\$[^$\n]+\$|\*\*[^*]+\*\*)/g);
        return (
          <p key={lineIdx} className="leading-relaxed">
            {segments.map((seg, idx) => {
              if (seg.startsWith('$$') && seg.endsWith('$$') && seg.length > 4) {
                return (
                  <MathText
                    key={idx}
                    latex={seg.slice(2, -2)}
                    displayMode
                    className="block my-2 overflow-x-auto"
                  />
                );
              }
              if (seg.startsWith('$') && seg.endsWith('$') && seg.length > 2) {
                return <MathText key={idx} latex={seg.slice(1, -1)} />;
              }
              if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
                return (
                  <strong key={idx} className="font-semibold text-slate-900 dark:text-white">
                    {seg.slice(2, -2)}
                  </strong>
                );
              }
              return <Fragment key={idx}>{seg}</Fragment>;
            })}
          </p>
        );
      })}
    </div>
  );
}
