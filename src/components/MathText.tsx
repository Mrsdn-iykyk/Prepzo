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

function renderInlineMathOnly(text: string, keyPrefix: string) {
  const parts = text.split(/(\$[^$\n]+\$)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('$') && part.endsWith('$') && part.length > 2) {
      return <MathText key={`${keyPrefix}-${idx}`} latex={part.slice(1, -1)} />;
    }
    return <Fragment key={`${keyPrefix}-${idx}`}>{part}</Fragment>;
  });
}

function renderInlineSegments(line: string, keyPrefix: string) {
  const segments = line.split(/(\$\$[^$]+\$\$|\*\*[^*]+\*\*|\$[^$\n]+\$)/g);
  return segments.map((seg, idx) => {
    if (seg.startsWith('$$') && seg.endsWith('$$') && seg.length > 4) {
      return (
        <MathText
          key={`${keyPrefix}-${idx}`}
          latex={seg.slice(2, -2)}
          displayMode
          className="block my-2 overflow-x-auto"
        />
      );
    }
    if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
      return (
        <strong
          key={`${keyPrefix}-${idx}`}
          className="font-semibold text-slate-900 dark:text-white"
        >
          {renderInlineMathOnly(seg.slice(2, -2), `${keyPrefix}-${idx}-b`)}
        </strong>
      );
    }
    if (seg.startsWith('$') && seg.endsWith('$') && seg.length > 2) {
      return <MathText key={`${keyPrefix}-${idx}`} latex={seg.slice(1, -1)} />;
    }
    return <Fragment key={`${keyPrefix}-${idx}`}>{seg}</Fragment>;
  });
}

/**
 * Safely parses inline $...$ and display $$...$$ math + markdown headings, dividers, and **bold** tokens
 * without raw HTML injection of arbitrary text.
 */
export function RichMathText({ text, className = '' }: { text: string; className?: string }) {
  const lines = text.split('\n');
  return (
    <div className={`space-y-1.5 ${className}`}>
      {lines.map((line, lineIdx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={lineIdx} className="h-1" />;
        if (/^[-*_]{3,}$/.test(trimmed)) {
          return (
            <hr
              key={lineIdx}
              className="my-2 border-slate-200/80 dark:border-slate-700/70"
            />
          );
        }
        const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
        if (headingMatch) {
          return (
            <div
              key={lineIdx}
              className="pt-1 font-display font-bold text-slate-900 dark:text-white text-[13px] sm:text-sm tracking-tight"
            >
              {renderInlineSegments(headingMatch[2], `h-${lineIdx}`)}
            </div>
          );
        }
        return (
          <p key={lineIdx} className="leading-relaxed">
            {renderInlineSegments(line, `p-${lineIdx}`)}
          </p>
        );
      })}
    </div>
  );
}
