'use client';

import { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Paperclip, Send, Mic, FileText, Image as ImageIcon } from 'lucide-react';
import { sendChatMessage } from '../actions';
import { cx } from '@/components/ui';

export function ChatUI({ contactId, messages, contact }: { contactId: string, messages: any[], contact: any }) {
  const router = useRouter();
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [pending, setPending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView();
  }, [messages]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text && !file) return;
    setPending(true);
    const fd = new FormData();
    fd.append('text', text);
    if (file) fd.append('file', file);
    try {
      await sendChatMessage(contactId, fd);
      setText('');
      setFile(null);
      router.refresh();
    } catch(err) {
      alert('Failed to send message: ' + String(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex flex-col h-[70vh] bg-white rounded shadow border border-line">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-line bg-gray-50">
        <div className="w-10 h-10 bg-blue-100 text-blue-800 rounded-full flex items-center justify-center font-bold">
          {contact.name?.charAt(0) || '#'}
        </div>
        <div>
          <div className="font-semibold">{contact.name || contact.phone}</div>
          <div className="text-xs text-gray-500">{contact.phone}</div>
        </div>
      </div>

      {/* Message List */}
      <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4 bg-[#e5ddd5]">
        {messages.map((m) => {
          const isOut = m.direction === 'OUTBOUND';
          return (
            <div key={m.id} className={cx('flex flex-col max-w-[70%]', isOut ? 'self-end' : 'self-start')}>
              <div className={cx('px-3 py-2 rounded-lg relative', isOut ? 'bg-[#dcf8c6] rounded-tr-none' : 'bg-white rounded-tl-none shadow-sm')}>
                {m.mediaUrl && (
                  <div className="mb-2">
                    {m.mediaUrl.match(/\.(jpeg|jpg|png|webp)$/i) ? (
                      <img src={m.mediaUrl} className="max-w-full rounded" />
                    ) : m.mediaUrl.match(/\.(mp3|ogg|wav)$/i) ? (
                      <audio controls src={m.mediaUrl} className="w-[240px] h-10" />
                    ) : (
                      <a href={m.mediaUrl} target="_blank" className="flex items-center gap-2 text-blue-600 underline text-sm bg-black/5 p-2 rounded">
                        <FileText size={16} /> Document
                      </a>
                    )}
                  </div>
                )}
                {m.text && <div className="text-[15px] whitespace-pre-wrap">{m.text}</div>}
                <div className="text-[11px] text-gray-500 text-right mt-1.5 min-w-[50px]">
                  {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </div>
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <form onSubmit={handleSubmit} className="p-3 bg-[#f0f2f5] flex items-end gap-2 border-t border-line">
        <label className="cursor-pointer p-2 text-gray-600 hover:text-gray-800 transition">
          <Paperclip size={24} />
          <input type="file" className="hidden" onChange={(e) => setFile(e.target.files?.[0] || null)} />
        </label>
        
        <div className="flex-1 bg-white rounded-lg flex flex-col">
          {file && (
            <div className="px-3 py-2 bg-gray-100 text-sm border-b border-line flex items-center justify-between text-gray-700">
              <span className="truncate flex items-center gap-2">
                {file.type.startsWith('image') ? <ImageIcon size={16} /> : file.type.startsWith('audio') ? <Mic size={16} /> : <FileText size={16} />}
                {file.name}
              </span>
              <button type="button" onClick={() => setFile(null)} className="text-red-500 font-bold ml-2">×</button>
            </div>
          )}
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Type a message"
            className="w-full bg-transparent p-3 outline-none resize-none max-h-32 min-h-[44px]"
            rows={1}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit(e);
              }
            }}
          />
        </div>
        
        <button type="submit" disabled={pending || (!text && !file)} className="p-3 bg-[#00a884] text-white rounded-full hover:bg-[#008f6f] transition disabled:opacity-50 disabled:cursor-not-allowed">
          <Send size={20} className="ml-0.5" />
        </button>
      </form>
    </div>
  );
}
