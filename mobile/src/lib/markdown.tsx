import React from 'react';
import { Text, View } from 'react-native';
import type { TextStyle } from 'react-native';

// Lightweight markdown-lite renderer for AI replies -- Gemini/DeepSeek
// naturally write **bold**, bullet/numbered lists, and the odd heading.
// Mirrors static/owo-app.js's renderMarkdown (same reasoning: the model's
// raw markdown syntax was showing up as literal asterisks when just dumped
// into a plain Text node), but produces RN element trees instead of an
// HTML string since there's no innerHTML equivalent here.
export interface MarkdownStyles {
  text: TextStyle;
  bold: TextStyle;
  code: TextStyle;
}

let keySeq = 0;
function nextKey(prefix: string): string {
  keySeq += 1;
  return `${prefix}-${keySeq}`;
}

function renderInline(text: string, styles: MarkdownStyles): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  let remaining = text;
  const pattern = /\*\*(.+?)\*\*|`([^`]+?)`/;
  while (remaining.length) {
    const match = pattern.exec(remaining);
    if (!match) {
      parts.push(<Text key={nextKey('t')}>{remaining}</Text>);
      break;
    }
    if (match.index > 0) {
      parts.push(<Text key={nextKey('t')}>{remaining.slice(0, match.index)}</Text>);
    }
    if (match[1] !== undefined) {
      parts.push(
        <Text key={nextKey('b')} style={styles.bold}>
          {match[1]}
        </Text>
      );
    } else if (match[2] !== undefined) {
      parts.push(
        <Text key={nextKey('c')} style={styles.code}>
          {match[2]}
        </Text>
      );
    }
    remaining = remaining.slice(match.index + match[0].length);
  }
  return parts;
}

export function renderMarkdown(raw: string, styles: MarkdownStyles): React.ReactNode[] {
  const lines = (raw || '').split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*$/.test(line)) {
      i++;
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
        i++;
      }
      blocks.push(
        <View key={nextKey('ul')} style={{ marginVertical: 4 }}>
          {items.map((item) => (
            <View key={nextKey('li')} style={{ flexDirection: 'row', marginBottom: 2 }}>
              <Text style={styles.text}>{'• '}</Text>
              <Text style={[styles.text, { flex: 1 }]}>{renderInline(item, styles)}</Text>
            </View>
          ))}
        </View>
      );
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''));
        i++;
      }
      blocks.push(
        <View key={nextKey('ol')} style={{ marginVertical: 4 }}>
          {items.map((item, idx) => (
            <View key={nextKey('oli')} style={{ flexDirection: 'row', marginBottom: 2 }}>
              <Text style={styles.text}>{idx + 1}. </Text>
              <Text style={[styles.text, { flex: 1 }]}>{renderInline(item, styles)}</Text>
            </View>
          ))}
        </View>
      );
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    if (heading) {
      blocks.push(
        <Text key={nextKey('h')} style={[styles.text, styles.bold, { marginTop: 4, marginBottom: 2 }]}>
          {renderInline(heading[2], styles)}
        </Text>
      );
      i++;
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      !/^\s*$/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !/^#{1,3}\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push(
      <Text key={nextKey('p')} style={[styles.text, { marginBottom: 6 }]}>
        {paraLines.map((l, idx) => (
          <Text key={nextKey('pl')}>
            {idx > 0 ? '\n' : ''}
            {renderInline(l, styles)}
          </Text>
        ))}
      </Text>
    );
  }

  return blocks;
}
