import React, { useState, useEffect } from 'react';
import { ExternalLink, Trash2, Tag } from 'lucide-react';
import { motion } from 'framer-motion';

const BookmarkCard = ({ bookmark, onDelete, onUpdate, onTagClick, onCategoryClick }) => {
    const [isEditing, setIsEditing] = useState(false);
    const [editData, setEditData] = useState({
        category: bookmark.ai_analysis?.category || '',
        tags: bookmark.ai_analysis?.tags?.join(', ') || '',
        summary: bookmark.ai_analysis?.summary || ''
    });

    // Filter valid Base64 strings
    const images = bookmark.media?.filter(m => typeof m === 'string' && m.startsWith('data:image')) || [];

    const handleSave = () => {
        const updatedAnalysis = {
            ...bookmark.ai_analysis,
            category: editData.category,
            tags: editData.tags.split(',').map(t => t.trim()).filter(t => t),
            summary: editData.summary
        };
        onUpdate(bookmark.id, { ...bookmark, ai_analysis: updatedAnalysis });
        setIsEditing(false);
    };

    return (
        <motion.div
            layout
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9 }}
            className="bg-gray-900 border border-gray-800 rounded-xl overflow-hidden hover:border-gray-600 transition-colors shadow-lg"
        >
            {/* Images */}
            {images.length > 0 && (
                <div className={`grid gap-1 ${images.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                    {images.map((url, i) => (
                        <img
                            key={i}
                            src={url}
                            alt="Tweet media"
                            className="w-full h-48 object-cover"
                        />
                    ))}
                </div>
            )}

            <div className="p-4">
                {/* Header */}
                <div className="flex justify-between items-start mb-2">
                    <div>
                        <h4 className="font-bold text-white">{bookmark.author}</h4>
                        <span className="text-xs text-gray-400">{new Date(bookmark.timestamp).toLocaleDateString()}</span>
                    </div>
                    <a
                        href={`https://x.com/i/status/${bookmark.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-400 hover:text-blue-300"
                    >
                        <ExternalLink size={16} />
                    </a>
                </div>

                {/* Text */}
                <p className="text-gray-300 text-sm mb-4 whitespace-pre-wrap">
                    {bookmark.text}
                </p>

                {/* AI Analysis / Edit Mode */}
                {isEditing ? (
                    <div className="mb-3 space-y-2 bg-gray-800 p-2 rounded">
                        <input
                            type="text"
                            value={editData.category}
                            onChange={e => setEditData({ ...editData, category: e.target.value })}
                            placeholder="Category"
                            className="w-full bg-gray-700 text-white text-xs p-1 rounded border border-gray-600"
                        />
                        <input
                            type="text"
                            value={editData.tags}
                            onChange={e => setEditData({ ...editData, tags: e.target.value })}
                            placeholder="Tags (comma separated)"
                            className="w-full bg-gray-700 text-white text-xs p-1 rounded border border-gray-600"
                        />
                        <textarea
                            value={editData.summary}
                            onChange={e => setEditData({ ...editData, summary: e.target.value })}
                            placeholder="Summary"
                            className="w-full bg-gray-700 text-white text-xs p-1 rounded border border-gray-600"
                            rows={2}
                        />
                        <div className="flex justify-end gap-2">
                            <button onClick={() => setIsEditing(false)} className="text-xs text-gray-400 hover:text-white">Cancel</button>
                            <button onClick={handleSave} className="text-xs bg-blue-600 text-white px-2 py-1 rounded hover:bg-blue-500">Save</button>
                        </div>
                    </div>
                ) : (
                    bookmark.ai_analysis && (
                        <div className="mb-3 group relative">
                            <div className="flex flex-wrap gap-2 mb-1">
                                <button
                                    onClick={() => onCategoryClick && onCategoryClick(bookmark.ai_analysis.category)}
                                    className="px-2 py-0.5 bg-purple-900/50 text-purple-300 text-xs rounded-full border border-purple-700 hover:bg-purple-800 transition-colors cursor-pointer"
                                    title="Filter by Category"
                                >
                                    {bookmark.ai_analysis.category}
                                </button>
                                {bookmark.ai_analysis.tags?.map(tag => (
                                    <button
                                        key={tag}
                                        onClick={() => onTagClick && onTagClick(tag)}
                                        className="px-2 py-0.5 bg-gray-800 text-gray-400 text-xs rounded-full flex items-center gap-1 hover:bg-gray-700 hover:text-white transition-colors cursor-pointer"
                                        title="Search by Tag"
                                    >
                                        <Tag size={10} /> {tag}
                                    </button>
                                ))}
                            </div>
                            {bookmark.ai_analysis.summary && (
                                <p className="text-xs text-gray-500 italic border-l-2 border-gray-700 pl-2">
                                    "{bookmark.ai_analysis.summary}"
                                </p>
                            )}
                            <button
                                onClick={() => setIsEditing(true)}
                                className="absolute top-0 right-0 opacity-0 group-hover:opacity-100 text-gray-400 hover:text-white text-xs bg-gray-800 px-1 rounded"
                            >
                                Edit
                            </button>
                        </div>
                    )
                )}

                {/* Actions */}
                <div className="flex justify-end mt-2 pt-2 border-t border-gray-800">
                    <button
                        onClick={() => onDelete(bookmark.id)}
                        className="text-red-400 hover:text-red-300 p-1 rounded hover:bg-red-900/20 transition-colors"
                    >
                        <Trash2 size={16} />
                    </button>
                </div>
            </div>
        </motion.div>
    );
};

export default BookmarkCard;
