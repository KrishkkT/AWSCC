'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createClient } from '@/utils/supabase/client';
import * as xlsx from 'xlsx';
import { motion, AnimatePresence } from 'framer-motion';
import {
    Mail, Send, Upload, FileSpreadsheet, Paperclip, X, Check,
    AlertCircle, CheckCircle2, Users, Eye, Sparkles, Layers,
    RefreshCw, FileText, Image as ImageIcon, Video, FileArchive,
    ArrowRight, Smartphone, Monitor, ShieldCheck, Trash2, Plus,
    Palette, Split, Edit3, CheckSquare, Square, Filter, ChevronRight,
    UserCheck, Clock, Table, Zap, Download, FileCheck, ChevronLeft, RotateCcw, Copy,
    Tag, Tags, Calendar, Hash, Link as LinkIcon, Type, Sliders, Columns, ExternalLink
} from 'lucide-react';
import { THEME_PRESETS, interpolateVariables, buildMinimalistEmailHtml, extractNameFromEmail } from '@/lib/minimalistEmailTemplate';

// ─────────────────────────────────────────────────────────────
// Default Campaign Configurations
// ─────────────────────────────────────────────────────────────
const DEFAULT_SUBJECT = 'Important Update from AWS Student Builder Group';
const DEFAULT_BODY = `Hello {{name}},\n\nWe are pleased to share an important announcement regarding our upcoming initiatives and activities at AWS Student Builder Group DDU.\n\nPlease find the attached documents for complete details and guidelines.\n\nWarm regards,\nAWS Student Builder Group Team`;

const createNewGroup = (
    id,
    name,
    subject = DEFAULT_SUBJECT,
    body = DEFAULT_BODY,
    themeKey = 'aws',
    headerTitle = 'AWS Cloud Community',
    badgeText = 'AWS SBG DDU',
    footerText = 'AWS Student Builder Group • Dharmsinh Desai University'
) => ({
    id,
    name,
    subject,
    messageBody: body,
    attachments: [],
    themeKey,
    headerTitle,
    badgeText,
    footerText
});

// Helper for fuzzy filename to recipient matching
function matchFileToRecipient(filename, recipients = []) {
    const base = filename.replace(/\.[^/.]+$/, '').toLowerCase().trim();
    const normalized = base.replace(/[-_+.]/g, ' ');

    let bestMatch = null;
    let bestScore = 0;

    for (const r of recipients) {
        const email = (r.email || '').toLowerCase().trim();
        const emailUser = email.split('@')[0] || '';
        const name = (r.name || '').toLowerCase().trim();
        const firstName = (r.first_name || '').toLowerCase().trim();
        const lastName = (name.split(' ').slice(1).join(' ') || '').toLowerCase().trim();

        let score = 0;
        if (base.includes(email)) score = 100;
        else if (emailUser.length >= 3 && (base.includes(emailUser) || normalized.includes(emailUser.replace(/[._+]/g, ' ')))) score = 90;
        else if (name.length >= 3 && normalized.includes(name)) score = 85;
        else if (firstName.length >= 3 && lastName.length >= 3 && normalized.includes(firstName) && normalized.includes(lastName)) score = 80;
        else if (firstName.length >= 3 && normalized.includes(firstName)) score = 60;

        if (score > bestScore) {
            bestScore = score;
            bestMatch = r;
        }
    }

    return {
        recipient: bestScore >= 60 ? bestMatch : null,
        score: bestScore
    };
}

// ─────────────────────────────────────────────────────────────
// Step / Sequence Auto-Fill Generator Helpers
// ─────────────────────────────────────────────────────────────
function normalizeTagKey(k) {
    return String(k || '').toLowerCase().replace(/[\s_\-]+/g, '');
}

function parseSingleTimeToken(str, defaultMeridian = null) {
    if (!str || typeof str !== 'string') return null;
    const clean = str.trim();
    // Matches "10:00", "10:00 AM", "10am", "10.30", "14:15", "10"
    const match = clean.match(/(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})?\s*(am|pm)?/i);
    if (!match) return null;

    let h = parseInt(match[1], 10);
    const m = match[2] ? parseInt(match[2], 10) : 0;
    let mer = match[3] ? match[3].toLowerCase() : (defaultMeridian || null);

    // Contextual AM/PM inference if not provided:
    // Typical business / interview hours: 1 to 6 is usually PM (13:00 to 18:00)
    // 7 to 11 is usually AM
    // 12 is 12 PM (noon)
    if (!mer) {
        if (h >= 1 && h <= 6) mer = 'pm';
        else if (h >= 7 && h <= 11) mer = 'am';
        else if (h === 12) mer = 'pm';
    }

    if (mer === 'pm' && h < 12) h += 12;
    if (mer === 'am' && h === 12) h = 0;

    return {
        totalMinutes: ((h * 60) + m) % (24 * 60),
        is12h: Boolean(match[3] || defaultMeridian || h < 24)
    };
}

function parseFlexibleTime(str) {
    if (!str || typeof str !== 'string') {
        return { totalMinutes: 10 * 60, is12h: true, detectedStep: null, isRange: false };
    }
    const clean = str.trim();

    // Check if input represents a range (e.g. "10:00 AM - 10:15 AM", "10:00 to 10:30", "10-10:15")
    const rangeParts = clean.split(/\s*(?:-|–|—|\bto\b|\buntil\b)\s*/i).filter(Boolean);

    if (rangeParts.length >= 2) {
        const endMerMatch = rangeParts[1].match(/(am|pm)/i);
        const endMeridian = endMerMatch ? endMerMatch[1].toLowerCase() : null;

        const startParsed = parseSingleTimeToken(rangeParts[0], endMeridian);
        const endParsed = parseSingleTimeToken(rangeParts[1]);

        if (startParsed && endParsed) {
            let diff = endParsed.totalMinutes - startParsed.totalMinutes;
            if (diff < 0) diff += 24 * 60; // crossed midnight

            return {
                totalMinutes: startParsed.totalMinutes,
                is12h: startParsed.is12h,
                detectedStep: (diff > 0 && diff <= 360) ? diff : null,
                isRange: true
            };
        }
    }

    const single = parseSingleTimeToken(clean);
    if (single) {
        return {
            totalMinutes: single.totalMinutes,
            is12h: single.is12h,
            detectedStep: null,
            isRange: false
        };
    }

    return { totalMinutes: 10 * 60, is12h: true, detectedStep: null, isRange: false };
}

function formatMinutesToTime(totalMinutes, is12h = true) {
    const normalized = ((totalMinutes % (24 * 60)) + (24 * 60)) % (24 * 60);
    const h = Math.floor(normalized / 60);
    const m = normalized % 60;
    const mm = m < 10 ? `0${m}` : `${m}`;

    if (!is12h) {
        const hh = h < 10 ? `0${h}` : `${h}`;
        return `${hh}:${mm}`;
    }

    const mer = h >= 12 ? 'PM' : 'AM';
    let h12 = h % 12;
    if (h12 === 0) h12 = 12;
    return `${h12}:${mm} ${mer}`;
}

function formatNumberSequence(pattern, step, index) {
    const cleanPattern = (pattern || '').trim();
    if (!cleanPattern) return String(index + 1);

    const match = cleanPattern.match(/^(.*?)(\d+)$/);
    if (match) {
        const prefix = match[1];
        const numStr = match[2];
        const numDigits = numStr.length;
        const startNum = parseInt(numStr, 10);
        const currentNum = startNum + (index * step);
        const paddedNum = String(Math.max(0, currentNum)).padStart(numDigits, '0');
        return `${prefix}${paddedNum}`;
    }

    return `${cleanPattern} ${index + 1}`;
}

function formatDateSequence(startDateStr, stepDays, index) {
    if (!startDateStr) return '';
    try {
        const d = new Date(startDateStr);
        if (isNaN(d.getTime())) return startDateStr;
        d.setDate(d.getDate() + (index * stepDays));
        return d.toISOString().split('T')[0];
    } catch {
        return startDateStr;
    }
}

// Detect column data type based on column key or sample value
function detectColumnType(key = '', sampleVal = '') {
    const k = String(key).toLowerCase();
    const s = String(sampleVal || '').trim();

    if (k.includes('time') || k.includes('slot') || /[:.]\d{2}|(am|pm)/i.test(s)) {
        return 'TIME';
    }
    if (k.includes('date') || k.includes('day') || /^\d{4}-\d{2}-\d{2}/.test(s)) {
        return 'DATE';
    }
    if (k.includes('link') || k.includes('url') || k.includes('meet') || k.includes('zoom') || /^https?:\/\//i.test(s)) {
        return 'LINK';
    }
    if (k.includes('status') || k.includes('stage') || k.includes('result') || k.includes('decision') || k.includes('round')) {
        return 'STATUS';
    }
    if (k.includes('num') || k.includes('id') || k.includes('seat') || k.includes('desk') || k.includes('token') || /^(.*?)(\d+)$/.test(s)) {
        return 'NUMBER';
    }
    return 'TEXT';
}

function renderTypeIcon(type, size = 12) {
    switch (type) {
        case 'TIME':
            return <Clock size={size} className="text-amber-400" />;
        case 'NUMBER':
            return <Hash size={size} className="text-emerald-400" />;
        case 'DATE':
            return <Calendar size={size} className="text-indigo-400" />;
        case 'LINK':
            return <LinkIcon size={size} className="text-cyan-400" />;
        case 'STATUS':
            return <Sparkles size={size} className="text-purple-400" />;
        case 'TEXT':
        default:
            return <Type size={size} className="text-sky-400" />;
    }
}

function computeDynamicValue(type, config, index) {
    if (!config) return '';
    if (type === 'TIME') {
        const { startTime, stepMinutes, is12h, includeEndTime } = config;
        const parsed = parseFlexibleTime(startTime);
        const step = parseInt(stepMinutes, 10) || parsed.detectedStep || 15;
        const shouldIncludeEnd = Boolean(includeEndTime || parsed.isRange);
        const use12h = is12h !== undefined ? is12h : parsed.is12h;

        const startTotal = parsed.totalMinutes + (index * step);
        const formattedStart = formatMinutesToTime(startTotal, use12h);
        if (shouldIncludeEnd) {
            const endTotal = startTotal + step;
            const formattedEnd = formatMinutesToTime(endTotal, use12h);
            return `${formattedStart} - ${formattedEnd}`;
        }
        return formattedStart;
    }
    if (type === 'NUMBER') {
        const { startPattern, stepNumber } = config;
        const step = parseInt(stepNumber, 10) || 1;
        return formatNumberSequence(startPattern, step, index);
    }
    if (type === 'DATE') {
        const { startDate, stepDays } = config;
        const step = parseInt(stepDays, 10) || 1;
        return formatDateSequence(startDate, step, index);
    }
    if (type === 'LINK') {
        const { startPattern, stepNumber, fixedValue } = config;
        const raw = (startPattern || fixedValue || '').trim();
        if (!raw) return '';
        if (raw.includes('{n}')) {
            const step = parseInt(stepNumber, 10) || 1;
            const currentVal = 1 + (index * step);
            return raw.replace(/\{n\}/g, String(currentVal));
        }
        if (/^(.*?)(\d+)$/.test(raw)) {
            const step = parseInt(stepNumber, 10) || 1;
            return formatNumberSequence(raw, step, index);
        }
        return raw;
    }
    if (type === 'STATUS') {
        return config.fixedValue || config.startPattern || 'Pending';
    }
    // TEXT / FIXED
    const raw = (config.startPattern || config.fixedValue || '').trim();
    if (raw.includes('{n}')) {
        const step = parseInt(config.stepNumber, 10) || 1;
        const currentVal = 1 + (index * step);
        return raw.replace(/\{n\}/g, String(currentVal));
    }
    if (/^(.*?)(\d+)$/.test(raw)) {
        const step = parseInt(config.stepNumber, 10) || 1;
        return formatNumberSequence(raw, step, index);
    }
    return raw || '';
}

// Normalized recipient dynamic property lookup
function getRecipientDynamicValue(recipient, tagKey) {
    if (!recipient || !tagKey) return '';
    // 1. Direct match
    if (recipient[tagKey] !== undefined && recipient[tagKey] !== null) {
        return String(recipient[tagKey]);
    }
    // 2. Exact lowercase match
    const lower = String(tagKey).toLowerCase();
    for (const [k, v] of Object.entries(recipient)) {
        if (k.toLowerCase() === lower && v !== undefined && v !== null) {
            return String(v);
        }
    }
    // 3. Normalized match (ignoring spaces, underscores, hyphens)
    const norm = normalizeTagKey(tagKey);
    for (const [k, v] of Object.entries(recipient)) {
        if (normalizeTagKey(k) === norm && v !== undefined && v !== null) {
            return String(v);
        }
    }
    // 4. Time / Slot smart fallback
    if (norm.includes('time') || norm.includes('slot')) {
        for (const [k, v] of Object.entries(recipient)) {
            const kn = normalizeTagKey(k);
            if ((kn.includes('time') || kn.includes('slot')) && v !== undefined && v !== null && String(v).trim() !== '') {
                return String(v);
            }
        }
    }
    return '';
}

// Normalized recipient dynamic property setter (syncs across key variants)
function setRecipientDynamicValue(recipient, tagKey, value) {
    if (!recipient) return recipient;
    const next = { ...recipient, [tagKey]: value };
    const norm = normalizeTagKey(tagKey);
    for (const k of Object.keys(recipient)) {
        if (normalizeTagKey(k) === norm) {
            next[k] = value;
        }
    }
    return next;
}

export default function AdminCampaignStudioPage() {
    const supabase = createClient();

    // ─────────────────────────────────────────────────────────────
    // Admin Auth State
    // ─────────────────────────────────────────────────────────────
    const [profile, setProfile] = useState(null);

    // ─────────────────────────────────────────────────────────────
    // Campaign Mode: 'GROUPS' | 'INDIVIDUAL'
    // ─────────────────────────────────────────────────────────────
    const [campaignMode, setCampaignMode] = useState('GROUPS');

    // ─────────────────────────────────────────────────────────────
    // Recipients State
    // ─────────────────────────────────────────────────────────────
    // Array of { id, email, name, first_name, groupId, customSubject, customBody, customAttachments, ...extraFields }
    const [recipients, setRecipients] = useState([]);
    const [selectedRecipientIds, setSelectedRecipientIds] = useState(new Set());
    const [tableSearch, setTableSearch] = useState('');
    const [activeGroupFilter, setActiveGroupFilter] = useState('ALL');
    const [tableViewMode, setTableViewMode] = useState('standard'); // 'standard' | 'spreadsheet'
    const [copiedTag, setCopiedTag] = useState('');

    // ─────────────────────────────────────────────────────────────
    // Custom Dynamic Tags State
    // ─────────────────────────────────────────────────────────────
    const [customTags, setCustomTags] = useState([]);
    const [selectedDynamicTag, setSelectedDynamicTag] = useState('');

    // Modal: Create Dynamic Tag with Step / Type Selection
    const [createTagModalOpen, setCreateTagModalOpen] = useState(false);
    const [newTagName, setNewTagName] = useState('');
    const [newTagGenType, setNewTagGenType] = useState('TIME'); // 'TIME' | 'NUMBER' | 'DATE' | 'FIXED'
    const [newTagStartTime, setNewTagStartTime] = useState('10:00 AM');
    const [newTagStepMinutes, setNewTagStepMinutes] = useState(15);
    const [newTagIs12h, setNewTagIs12h] = useState(true);
    const [newTagIncludeEndTime, setNewTagIncludeEndTime] = useState(false);
    const [newTagStartPattern, setNewTagStartPattern] = useState('Desk-101');
    const [newTagStepNumber, setNewTagStepNumber] = useState(1);
    const [newTagStartDate, setNewTagStartDate] = useState(new Date().toISOString().split('T')[0]);
    const [newTagStepDays, setNewTagStepDays] = useState(1);
    const [newTagFixedValue, setNewTagFixedValue] = useState('');

    // Modal: Universal Set Dynamic Tag & Step Generator for Any Tag
    const [stepGenModal, setStepGenModal] = useState({
        isOpen: false,
        tagKey: '',
        targetScope: 'ALL', // 'ALL' | 'SELECTED'
        type: 'TIME', // 'TIME' | 'NUMBER' | 'DATE' | 'FIXED'
        startTime: '10:00 AM',
        stepMinutes: 15,
        is12h: true,
        includeEndTime: false,
        startPattern: 'Desk-101',
        stepNumber: 1,
        startDate: new Date().toISOString().split('T')[0],
        stepDays: 1,
        fixedValue: ''
    });

    // ─────────────────────────────────────────────────────────────
    // Groups State
    // ─────────────────────────────────────────────────────────────
    const [groups, setGroups] = useState([
        createNewGroup('group_1', 'Group 1', 'Important Update: Session 1 Details')
    ]);
    const [activeGroupId, setActiveGroupId] = useState('group_1');

    // Base email template used in 'INDIVIDUAL' mode or as fallback
    const [baseTemplate, setBaseTemplate] = useState({
        subject: DEFAULT_SUBJECT,
        messageBody: DEFAULT_BODY,
        attachments: [],
        themeKey: 'aws',
        headerTitle: 'AWS Cloud Community',
        badgeText: 'AWS SBG DDU',
        footerText: 'AWS Student Builder Group • Dharmsinh Desai University'
    });

    // ─────────────────────────────────────────────────────────────
    // MODAL 1: Dynamic Subject & Body Editor Modal
    // ─────────────────────────────────────────────────────────────
    const [composeModal, setComposeModal] = useState({
        isOpen: false,
        targetType: 'GROUP', // 'GROUP' | 'INDIVIDUAL' | 'BASE'
        targetId: '',
        title: '',
        subtitle: '',
        subject: '',
        messageBody: '',
        attachments: [],
        themeKey: 'aws',
        headerTitle: 'AWS Cloud Community',
        badgeText: 'AWS SBG DDU',
        footerText: 'AWS Student Builder Group • Dharmsinh Desai University',
        previewRecipientIndex: 0,
        viewMode: 'split' // 'split' | 'edit' | 'preview'
    });
    const composeSubjectInputRef = useRef(null);
    const composeTextareaRef = useRef(null);
    const composeAttachmentInputRef = useRef(null);

    // ─────────────────────────────────────────────────────────────
    // MODAL 2: Single Recipient Preview Modal
    // ─────────────────────────────────────────────────────────────
    const [previewModal, setPreviewModal] = useState({
        isOpen: false,
        recipient: null,
        previewDevice: 'desktop', // 'desktop' | 'mobile'
        mode: 'visual'
    });

    // ─────────────────────────────────────────────────────────────
    // MODAL 3: Import / Add Recipients Modal
    // ─────────────────────────────────────────────────────────────
    const [importModalOpen, setImportModalOpen] = useState(false);
    const [importTab, setImportTab] = useState('UPLOAD'); // 'UPLOAD' | 'MEMBERS' | 'EVENTS' | 'MANUAL'
    const [uploadedFileName, setUploadedFileName] = useState('');
    const [uploadedRawData, setUploadedRawData] = useState([]);
    const [uploadedColumns, setUploadedColumns] = useState([]);
    const [emailCol, setEmailCol] = useState('');
    const [nameCol, setNameCol] = useState('');
    const [subjectCol, setSubjectCol] = useState('');
    const [bodyCol, setBodyCol] = useState('');
    const [dbMembers, setDbMembers] = useState([]);
    const [dbEvents, setDbEvents] = useState([]);
    const [selectedEventId, setSelectedEventId] = useState('');
    const [eventAttendees, setEventAttendees] = useState([]);
    const [manualEmailsText, setManualEmailsText] = useState('');
    const fileInputRef = useRef(null);

    // ─────────────────────────────────────────────────────────────
    // MODAL 4: Group Splitter Modal (e.g. 50 into 5 groups of 10)
    // ─────────────────────────────────────────────────────────────
    const [splitModalOpen, setSplitModalOpen] = useState(false);
    const [splitNumGroups, setSplitNumGroups] = useState('5');
    const [splitCustomCounts, setSplitCustomCounts] = useState('10, 40');
    const [splitStrategy, setSplitStrategy] = useState('EQUAL'); // 'EQUAL' | 'CUSTOM'

    // ─────────────────────────────────────────────────────────────
    // MODAL 5: Bulk Auto-Match PDFs Modal
    // ─────────────────────────────────────────────────────────────
    const [bulkMatchModalOpen, setBulkMatchModalOpen] = useState(false);
    const [bulkFiles, setBulkFiles] = useState([]);
    const bulkFileInputRef = useRef(null);

    // ─────────────────────────────────────────────────────────────
    // MODAL 6: Bulk Action Modal (Set Subject / Body / Attachment for selected)
    // ─────────────────────────────────────────────────────────────
    const [bulkActionModal, setBulkActionModal] = useState({
        isOpen: false,
        actionType: 'SUBJECT', // 'SUBJECT' | 'BODY' | 'ATTACHMENT'
        tagKey: '',
        value: '',
        files: []
    });
    const bulkActionFileInputRef = useRef(null);

    // Row Attachment Handler (for spreadsheet mode)
    const rowAttachmentInputRef = useRef(null);
    const [activeRowAttachmentTargetId, setActiveRowAttachmentTargetId] = useState(null);

    // ─────────────────────────────────────────────────────────────
    // MODAL 7: Broadcast / Send Campaign Modal
    // ─────────────────────────────────────────────────────────────
    const [broadcastModalOpen, setBroadcastModalOpen] = useState(false);
    const [testEmail, setTestEmail] = useState('');
    const [isSendingTest, setIsSendingTest] = useState(false);
    const [testResult, setTestResult] = useState(null);
    const [isBroadcasting, setIsBroadcasting] = useState(false);
    const [broadcastResult, setBroadcastResult] = useState(null);
    const [broadcastProgress, setBroadcastProgress] = useState({
        sent: 0,
        failed: 0,
        total: 0,
        currentChunk: 0,
        totalChunks: 0,
        statusText: ''
    });

    // ─────────────────────────────────────────────────────────────
    // 1. Initial Load: User & Database Meta
    // ─────────────────────────────────────────────────────────────
    useEffect(() => {
        async function init() {
            try {
                const { data: { user } } = await supabase.auth.getUser();
                if (user) {
                    const { data: prof } = await supabase
                        .from('profiles')
                        .select('*')
                        .eq('id', user.id)
                        .single();
                    setProfile(prof || { email: user.email, full_name: user.email, role: 'admin' });
                    setTestEmail(user.email || '');
                }

                const res = await fetch('/api/admin/campaigns');
                if (res.ok) {
                    const data = await res.json();
                    setDbMembers(data.members || []);
                    setDbEvents(data.events || []);
                }
            } catch (err) {
                console.error('[Admin Campaigns Init Error]:', err);
            }
        }
        init();
    }, [supabase]);

    useEffect(() => {
        if (!selectedEventId) {
            setEventAttendees([]);
            return;
        }
        async function fetchAttendees() {
            try {
                const res = await fetch(`/api/admin/campaigns?action=event-attendees&eventId=${selectedEventId}`);
                if (res.ok) {
                    const data = await res.json();
                    setEventAttendees(data.recipients || []);
                }
            } catch (e) {
                console.error(e);
            }
        }
        fetchAttendees();
    }, [selectedEventId]);

    // ─────────────────────────────────────────────────────────────
    // Computed Helpers
    // ─────────────────────────────────────────────────────────────
    const activeGroup = useMemo(() => {
        return groups.find(g => g.id === activeGroupId) || groups[0];
    }, [groups, activeGroupId]);

    const activeGroupRecipients = useMemo(() => {
        return recipients.filter(r => r.groupId === activeGroupId);
    }, [recipients, activeGroupId]);

    // Filtered Recipients for Search & Group Filtering
    const filteredRecipients = useMemo(() => {
        const q = (tableSearch || '').toLowerCase().trim();
        return recipients.filter(r => {
            if (campaignMode === 'GROUPS' && activeGroupFilter !== 'ALL' && r.groupId !== activeGroupFilter) return false;
            if (!q) return true;
            if ((r.email || '').toLowerCase().includes(q) || (r.name || '').toLowerCase().includes(q)) return true;
            // Also search dynamic tag values
            for (const [k, v] of Object.entries(r)) {
                if (typeof v === 'string' && v.toLowerCase().includes(q)) return true;
            }
            return false;
        });
    }, [recipients, tableSearch, campaignMode, activeGroupFilter]);

    // Dynamic variable tags available across system, user-created tags, and sheet columns
    const availableTags = useMemo(() => {
        const base = [
            { tag: '{{name}}', key: 'name', label: 'Full Name' },
            { tag: '{{first_name}}', key: 'first_name', label: 'First Name' },
            { tag: '{{email}}', key: 'email', label: 'Email Address' }
        ];

        // 1. User-created custom tags
        customTags.forEach(ct => {
            if (!base.some(b => normalizeTagKey(b.key) === normalizeTagKey(ct.key))) {
                base.push({
                    tag: `{{${ct.key}}}`,
                    key: ct.key,
                    label: ct.label || ct.key.replace(/_/g, ' ')
                });
            }
        });

        // 2. Extra columns from imported spreadsheet or attendees
        if (recipients.length > 0) {
            const sample = recipients[0];
            const reserved = new Set(['id', 'email', 'name', 'first_name', 'groupId', 'customSubject', 'customBody', 'customAttachments', 'customHeaderTitle', 'customBadgeText', 'customFooterText']);
            Object.keys(sample).forEach(k => {
                if (!reserved.has(k) && !base.some(b => normalizeTagKey(b.key) === normalizeTagKey(k))) {
                    base.push({
                        tag: `{{${k}}}`,
                        key: k,
                        label: k.replace(/_/g, ' ')
                    });
                }
            });
        }
        return base;
    }, [recipients, customTags]);

    // Dynamic columns list for the Data Grid (Enterprise multi-column support)
    const dynamicColumns = useMemo(() => {
        const cols = [];
        const seenNorms = new Set([
            'id', 'email', 'name', 'first_name', 'groupid',
            'customsubject', 'custombody', 'customattachments',
            'customheadertitle', 'custombadgetext', 'customfootertext'
        ]);

        // 1. User-created custom tags
        customTags.forEach(ct => {
            const norm = normalizeTagKey(ct.key);
            if (!seenNorms.has(norm)) {
                seenNorms.add(norm);
                cols.push({
                    key: ct.key,
                    label: ct.label || ct.key.replace(/_/g, ' '),
                    tag: `{{${ct.key}}}`,
                    type: ct.type || 'TEXT',
                    config: ct.config || {},
                    isCustom: true
                });
            }
        });

        // 2. Extra columns discovered from imported sheet or data
        if (recipients.length > 0) {
            const sampleKeys = new Set();
            recipients.slice(0, 15).forEach(r => Object.keys(r).forEach(k => sampleKeys.add(k)));

            sampleKeys.forEach(k => {
                const norm = normalizeTagKey(k);
                if (!seenNorms.has(norm)) {
                    seenNorms.add(norm);
                    let sampleVal = '';
                    for (const r of recipients) {
                        const val = r[k];
                        if (val !== undefined && val !== null && String(val).trim() !== '') {
                            sampleVal = String(val);
                            break;
                        }
                    }
                    const detectedType = detectColumnType(k, sampleVal);
                    cols.push({
                        key: k,
                        label: k.replace(/_/g, ' '),
                        tag: `{{${k}}}`,
                        type: detectedType,
                        config: {},
                        isCustom: false
                    });
                }
            });
        }

        return cols;
    }, [customTags, recipients]);

    // Currently active dynamic tag for quick actions
    const activeDynamicTag = useMemo(() => {
        if (selectedDynamicTag) {
            const direct = availableTags.find(t => t.key === selectedDynamicTag);
            if (direct) return direct.key;
            const norm = availableTags.find(t => normalizeTagKey(t.key) === normalizeTagKey(selectedDynamicTag));
            if (norm) return norm.key;
        }
        // Fallback: pick the first dynamic column, or 'name'
        if (dynamicColumns.length > 0) return dynamicColumns[0].key;
        const customOrExtra = availableTags.find(t => !['name', 'first_name', 'email'].includes(t.key));
        return customOrExtra ? customOrExtra.key : 'name';
    }, [selectedDynamicTag, availableTags, dynamicColumns]);

    const activeDynamicTagObj = useMemo(() => {
        return availableTags.find(t => t.key === activeDynamicTag) || availableTags[0];
    }, [availableTags, activeDynamicTag]);

    // Helper to calculate effective email content for any recipient
    const getEffectiveRecipientEmail = (recipient) => {
        if (!recipient) return null;

        let baseSub = '';
        let baseMsg = '';
        let baseAtts = [];
        let baseTheme = 'aws';
        let baseHeader = 'AWS Cloud Community';
        let baseBadge = 'AWS SBG DDU';
        let baseFooter = 'AWS Student Builder Group • Dharmsinh Desai University';

        if (campaignMode === 'GROUPS') {
            const grp = groups.find(g => g.id === recipient.groupId) || groups[0] || {};
            baseSub = grp.subject || DEFAULT_SUBJECT;
            baseMsg = grp.messageBody || DEFAULT_BODY;
            baseAtts = grp.attachments || [];
            baseTheme = grp.themeKey || 'aws';
            baseHeader = grp.headerTitle || 'AWS Cloud Community';
            baseBadge = grp.badgeText || 'AWS SBG DDU';
            baseFooter = grp.footerText || 'AWS Student Builder Group • Dharmsinh Desai University';
        } else {
            baseSub = baseTemplate.subject || DEFAULT_SUBJECT;
            baseMsg = baseTemplate.messageBody || DEFAULT_BODY;
            baseAtts = baseTemplate.attachments || [];
            baseTheme = baseTemplate.themeKey || 'aws';
            baseHeader = baseTemplate.headerTitle || 'AWS Cloud Community';
            baseBadge = baseTemplate.badgeText || 'AWS SBG DDU';
            baseFooter = baseTemplate.footerText || 'AWS Student Builder Group • Dharmsinh Desai University';
        }

        const effectiveSubject = recipient.customSubject?.trim() || baseSub;
        const effectiveBody = recipient.customBody?.trim() || baseMsg;
        const effectiveAttachments = (recipient.customAttachments && recipient.customAttachments.length > 0)
            ? recipient.customAttachments
            : baseAtts;

        const effectiveHeaderTitle = recipient.customHeaderTitle?.trim() || baseHeader;
        const effectiveBadgeText = recipient.customBadgeText?.trim() || baseBadge;
        const effectiveFooterText = recipient.customFooterText?.trim() || baseFooter;

        const interpolatedSubject = interpolateVariables(effectiveSubject, recipient);
        const interpolatedBody = interpolateVariables(effectiveBody, recipient);
        const interpolatedHeaderTitle = interpolateVariables(effectiveHeaderTitle, recipient);
        const interpolatedBadgeText = interpolateVariables(effectiveBadgeText, recipient);
        const interpolatedFooterText = interpolateVariables(effectiveFooterText, recipient);
        const themeConfig = THEME_PRESETS[baseTheme] || THEME_PRESETS.aws;

        const html = buildMinimalistEmailHtml({
            title: interpolatedSubject,
            preheader: interpolatedSubject,
            rawBody: interpolatedBody,
            header: {
                enabled: true,
                style: 'accent_bar',
                title: interpolatedHeaderTitle,
                badgeText: interpolatedBadgeText
            },
            footer: {
                enabled: true,
                style: 'minimal_line',
                customText: interpolatedFooterText,
                showUnsubscribe: true
            },
            theme: themeConfig,
            button: { enabled: false },
            attachments: effectiveAttachments
        });

        return {
            subject: interpolatedSubject,
            rawSubject: effectiveSubject,
            body: interpolatedBody,
            rawBody: effectiveBody,
            attachments: effectiveAttachments,
            html,
            themeKey: baseTheme,
            headerTitle: effectiveHeaderTitle,
            badgeText: effectiveBadgeText,
            footerText: effectiveFooterText,
            isCustomized: Boolean(
                recipient.customSubject ||
                recipient.customBody ||
                recipient.customHeaderTitle ||
                recipient.customBadgeText ||
                recipient.customFooterText ||
                (recipient.customAttachments && recipient.customAttachments.length > 0)
            )
        };
    };

    // ─────────────────────────────────────────────────────────────
    // 2. Open Dynamic Subject & Body Editor Modal
    // ─────────────────────────────────────────────────────────────
    const openGroupComposeModal = (group) => {
        setComposeModal({
            isOpen: true,
            targetType: 'GROUP',
            targetId: group.id,
            title: `Edit Group Email: ${group.name}`,
            subtitle: `Configure header branding, subject, body, and attachments for all recipients in this group`,
            subject: group.subject || '',
            messageBody: group.messageBody || '',
            attachments: group.attachments || [],
            themeKey: group.themeKey || 'aws',
            headerTitle: group.headerTitle || 'AWS Cloud Community',
            badgeText: group.badgeText || 'AWS SBG DDU',
            footerText: group.footerText || 'AWS Student Builder Group • Dharmsinh Desai University',
            previewRecipientIndex: 0,
            viewMode: 'split'
        });
    };

    const openIndividualComposeModal = (recipient) => {
        if (!recipient) return;
        const effective = getEffectiveRecipientEmail(recipient);

        setComposeModal({
            isOpen: true,
            targetType: 'INDIVIDUAL',
            targetId: recipient.id,
            title: `Personalize Email for: ${recipient.name}`,
            subtitle: `${recipient.email} • Overrides the group template with unique content or attachments`,
            subject: recipient.customSubject !== undefined ? recipient.customSubject : effective.rawSubject,
            messageBody: recipient.customBody !== undefined ? recipient.customBody : effective.rawBody,
            attachments: (recipient.customAttachments && recipient.customAttachments.length > 0)
                ? recipient.customAttachments
                : effective.attachments,
            themeKey: effective.themeKey,
            headerTitle: recipient.customHeaderTitle !== undefined ? recipient.customHeaderTitle : effective.headerTitle,
            badgeText: recipient.customBadgeText !== undefined ? recipient.customBadgeText : effective.badgeText,
            footerText: recipient.customFooterText !== undefined ? recipient.customFooterText : effective.footerText,
            previewRecipientIndex: 0,
            viewMode: 'split'
        });
    };

    const navigateIndividualComposer = (direction) => {
        const { targetId, subject, messageBody, attachments, headerTitle, badgeText, footerText } = composeModal;
        // 1. Save current recipient edits
        setRecipients(prev => prev.map(r => r.id === targetId ? {
            ...r,
            customSubject: subject,
            customBody: messageBody,
            customAttachments: attachments,
            customHeaderTitle: headerTitle,
            customBadgeText: badgeText,
            customFooterText: footerText
        } : r));

        // 2. Find target recipient index
        const currentIndex = recipients.findIndex(r => r.id === targetId);
        if (currentIndex === -1) return;
        const nextIndex = currentIndex + direction;
        if (nextIndex >= 0 && nextIndex < recipients.length) {
            const nextRec = recipients[nextIndex];
            const effective = getEffectiveRecipientEmail(nextRec);
            setComposeModal(prev => ({
                ...prev,
                targetId: nextRec.id,
                title: `Personalize Email for: ${nextRec.name}`,
                subtitle: `${nextRec.email} • Overrides the group template with unique content or attachments`,
                subject: nextRec.customSubject !== undefined ? nextRec.customSubject : effective.rawSubject,
                messageBody: nextRec.customBody !== undefined ? nextRec.customBody : effective.rawBody,
                attachments: (nextRec.customAttachments && nextRec.customAttachments.length > 0)
                    ? nextRec.customAttachments
                    : effective.attachments,
                themeKey: effective.themeKey,
                headerTitle: nextRec.customHeaderTitle !== undefined ? nextRec.customHeaderTitle : effective.headerTitle,
                badgeText: nextRec.customBadgeText !== undefined ? nextRec.customBadgeText : effective.badgeText,
                footerText: nextRec.customFooterText !== undefined ? nextRec.customFooterText : effective.footerText
            }));
        }
    };

    const openBaseComposeModal = () => {
        setComposeModal({
            isOpen: true,
            targetType: 'BASE',
            targetId: 'base',
            title: `Edit Default Email Template`,
            subtitle: `Applied to all candidates unless individually customized`,
            subject: baseTemplate.subject,
            messageBody: baseTemplate.messageBody,
            attachments: baseTemplate.attachments,
            themeKey: baseTemplate.themeKey,
            headerTitle: baseTemplate.headerTitle || 'AWS Cloud Community',
            badgeText: baseTemplate.badgeText || 'AWS SBG DDU',
            footerText: baseTemplate.footerText || 'AWS Student Builder Group • Dharmsinh Desai University',
            previewRecipientIndex: 0,
            viewMode: 'split'
        });
    };

    const saveComposeModal = (andNext = false) => {
        const { targetType, targetId, subject, messageBody, attachments, themeKey, headerTitle, badgeText, footerText } = composeModal;

        if (targetType === 'GROUP') {
            setGroups(prev => prev.map(g => g.id === targetId ? {
                ...g,
                subject,
                messageBody,
                attachments,
                themeKey,
                headerTitle,
                badgeText,
                footerText
            } : g));
            setComposeModal(prev => ({ ...prev, isOpen: false }));
        } else if (targetType === 'INDIVIDUAL') {
            setRecipients(prev => prev.map(r => r.id === targetId ? {
                ...r,
                customSubject: subject,
                customBody: messageBody,
                customAttachments: attachments,
                customHeaderTitle: headerTitle,
                customBadgeText: badgeText,
                customFooterText: footerText
            } : r));

            if (andNext) {
                const currentIndex = recipients.findIndex(r => r.id === targetId);
                if (currentIndex !== -1 && currentIndex < recipients.length - 1) {
                    const nextRec = recipients[currentIndex + 1];
                    const effective = getEffectiveRecipientEmail(nextRec);
                    setComposeModal(prev => ({
                        ...prev,
                        targetId: nextRec.id,
                        title: `Personalize Email for: ${nextRec.name}`,
                        subtitle: `${nextRec.email} • Overrides the group template with unique content or attachments`,
                        subject: nextRec.customSubject !== undefined ? nextRec.customSubject : effective.rawSubject,
                        messageBody: nextRec.customBody !== undefined ? nextRec.customBody : effective.rawBody,
                        attachments: (nextRec.customAttachments && nextRec.customAttachments.length > 0)
                            ? nextRec.customAttachments
                            : effective.attachments,
                        themeKey: effective.themeKey,
                        headerTitle: nextRec.customHeaderTitle !== undefined ? nextRec.customHeaderTitle : effective.headerTitle,
                        badgeText: nextRec.customBadgeText !== undefined ? nextRec.customBadgeText : effective.badgeText,
                        footerText: nextRec.customFooterText !== undefined ? nextRec.customFooterText : effective.footerText
                    }));
                    return;
                }
            }
            setComposeModal(prev => ({ ...prev, isOpen: false }));
        } else if (targetType === 'BASE') {
            setBaseTemplate({
                subject,
                messageBody,
                attachments,
                themeKey,
                headerTitle,
                badgeText,
                footerText
            });
            setComposeModal(prev => ({ ...prev, isOpen: false }));
        }
    };

    // Inline field update for recipients
    const handleUpdateRecipientField = (recipientId, field, value) => {
        setRecipients(prev => prev.map(r => r.id === recipientId ? { ...r, [field]: value } : r));
    };

    // Update dynamic tag value for a recipient
    const handleUpdateRecipientDynamicValue = (recipientId, tagKey, value) => {
        setRecipients(prev => prev.map(r => r.id === recipientId ? setRecipientDynamicValue(r, tagKey, value) : r));
    };

    // Quick Auto-Fill sequence down from a starting row in the table
    const handleQuickFillDown = (startRowIndex, tagKey, startValue) => {
        if (!tagKey) return;
        const cleanVal = String(startValue || '').trim();
        if (!cleanVal) return;

        const existingCustom = customTags.find(t => normalizeTagKey(t.key) === normalizeTagKey(tagKey));
        const detectedType = existingCustom?.type || detectColumnType(tagKey, cleanVal);
        let genConfig = {};

        if (detectedType === 'TIME') {
            const timeParsed = parseFlexibleTime(cleanVal);
            genConfig = {
                startTime: cleanVal,
                stepMinutes: existingCustom?.config?.stepMinutes || timeParsed.detectedStep || 15,
                is12h: timeParsed.is12h,
                includeEndTime: Boolean(timeParsed.isRange || existingCustom?.config?.includeEndTime)
            };
        } else if (detectedType === 'DATE') {
            genConfig = {
                startDate: cleanVal,
                stepDays: existingCustom?.config?.stepDays || 1
            };
        } else if (detectedType === 'LINK') {
            genConfig = {
                startPattern: cleanVal,
                stepNumber: existingCustom?.config?.stepNumber || 1,
                fixedValue: cleanVal
            };
        } else if (detectedType === 'NUMBER' || /^(.*?)(\d+)$/.test(cleanVal)) {
            genConfig = {
                startPattern: cleanVal,
                stepNumber: existingCustom?.config?.stepNumber || 1
            };
        } else if (detectedType === 'STATUS') {
            genConfig = {
                fixedValue: cleanVal,
                startPattern: cleanVal
            };
        } else {
            genConfig = {
                startPattern: cleanVal,
                fixedValue: cleanVal,
                stepNumber: 1
            };
        }

        // Auto-fill all rows starting from startRowIndex down
        setRecipients(prev => {
            let sequenceIndex = 0;
            return prev.map((r, idx) => {
                if (idx < startRowIndex) return r;
                const val = computeDynamicValue(detectedType, genConfig, sequenceIndex);
                sequenceIndex++;
                return setRecipientDynamicValue(r, tagKey, val);
            });
        });
    };

    // Create a new custom dynamic tag and automatically fill all recipients using type and step
    const handleCreateCustomTag = (e) => {
        if (e) e.preventDefault();
        const rawName = newTagName.trim();
        if (!rawName) return;

        const sanitizedKey = rawName
            .toLowerCase()
            .replace(/[^a-z0-9_]/g, '_')
            .replace(/_+/g, '_')
            .replace(/^_|_$/g, '');

        if (!sanitizedKey) {
            alert('Please enter a valid tag name (letters and numbers).');
            return;
        }

        const reserved = new Set(['id', 'email', 'name', 'first_name', 'groupId', 'customSubject', 'customBody', 'customAttachments', 'customHeaderTitle', 'customBadgeText', 'customFooterText']);
        if (reserved.has(sanitizedKey)) {
            alert(`The tag "${sanitizedKey}" is a reserved system tag.`);
            return;
        }

        const parsedTime = parseFlexibleTime(newTagStartTime);
        const resolvedStep = (newTagGenType === 'TIME' && parsedTime.detectedStep) ? parsedTime.detectedStep : (parseInt(newTagStepMinutes, 10) || 15);
        const resolvedIncludeEnd = (newTagGenType === 'TIME' && parsedTime.isRange) ? true : Boolean(newTagIncludeEndTime);

        const genConfig = {
            startTime: newTagStartTime,
            stepMinutes: resolvedStep,
            is12h: newTagIs12h,
            includeEndTime: resolvedIncludeEnd,
            startPattern: newTagStartPattern,
            stepNumber: newTagStepNumber,
            startDate: newTagStartDate,
            stepDays: newTagStepDays,
            fixedValue: newTagFixedValue
        };

        // Add or update custom tags list with type & generator configuration
        setCustomTags(prev => {
            const filtered = prev.filter(t => normalizeTagKey(t.key) !== normalizeTagKey(sanitizedKey));
            return [...filtered, { key: sanitizedKey, label: rawName, type: newTagGenType, config: genConfig }];
        });

        // Automatically populate all existing recipients with dynamic step-generated values
        setRecipients(prev => prev.map((r, idx) => {
            const generatedVal = computeDynamicValue(newTagGenType, genConfig, idx);
            return setRecipientDynamicValue(r, sanitizedKey, generatedVal);
        }));

        setSelectedDynamicTag(sanitizedKey);
        setNewTagName('');
        setCreateTagModalOpen(false);
    };

    // Apply Step Generator Sequence to Any Dynamic Tag across recipients
    const handleApplySequenceModal = () => {
        const { tagKey, targetScope, type, startTime, stepMinutes, is12h, includeEndTime, startPattern, stepNumber, startDate, stepDays, fixedValue } = stepGenModal;
        if (!tagKey) return;

        const parsedTime = parseFlexibleTime(startTime);
        const resolvedStep = (type === 'TIME' && parsedTime.detectedStep) ? parsedTime.detectedStep : (parseInt(stepMinutes, 10) || 15);
        const resolvedIncludeEnd = (type === 'TIME' && parsedTime.isRange) ? true : Boolean(includeEndTime);

        const genConfig = {
            startTime,
            stepMinutes: resolvedStep,
            is12h,
            includeEndTime: resolvedIncludeEnd,
            startPattern,
            stepNumber,
            startDate,
            stepDays,
            fixedValue
        };

        // Persist generator configuration into customTags so future imports inherit this sequence
        setCustomTags(prev => {
            const found = prev.find(t => normalizeTagKey(t.key) === normalizeTagKey(tagKey));
            if (found) {
                return prev.map(t => normalizeTagKey(t.key) === normalizeTagKey(tagKey) ? { ...t, type, config: genConfig } : t);
            }
            return [...prev, { key: tagKey, label: tagKey.replace(/_/g, ' '), type, config: genConfig }];
        });

        const shouldTargetAll = targetScope === 'ALL' || selectedRecipientIds.size === 0;
        let targetIndex = 0;
        setRecipients(prev => prev.map(r => {
            const isTarget = shouldTargetAll || selectedRecipientIds.has(r.id);
            if (!isTarget) return r;

            const val = computeDynamicValue(type, genConfig, targetIndex);
            targetIndex++;
            return setRecipientDynamicValue(r, tagKey, val);
        }));

        setSelectedDynamicTag(tagKey);
        setStepGenModal(prev => ({ ...prev, isOpen: false }));
    };

    // Open Step Generator for a specific tag
    const openStepGenerator = (tagKey, scope = 'ALL') => {
        const targetTag = tagKey || activeDynamicTag;
        const existingCustom = customTags.find(t => normalizeTagKey(t.key) === normalizeTagKey(targetTag));
        const existingCfg = existingCustom?.config || {};

        // If the first candidate already has a value for this tag, prefill it!
        const firstVal = recipients.length > 0 ? getRecipientDynamicValue(recipients[0], targetTag) : '';
        const detectedType = existingCustom?.type || detectColumnType(targetTag, firstVal);
        const initialStartTime = (detectedType === 'TIME' && firstVal) ? firstVal : (existingCfg.startTime || '10:00 AM');
        const parsedInitial = parseFlexibleTime(initialStartTime);

        setStepGenModal({
            isOpen: true,
            tagKey: targetTag,
            targetScope: (scope === 'SELECTED' && selectedRecipientIds.size > 0) ? 'SELECTED' : 'ALL',
            type: detectedType,
            startTime: initialStartTime,
            stepMinutes: parsedInitial.detectedStep || existingCfg.stepMinutes || 15,
            is12h: parsedInitial.is12h !== undefined ? parsedInitial.is12h : (existingCfg.is12h !== undefined ? existingCfg.is12h : true),
            includeEndTime: parsedInitial.isRange || Boolean(existingCfg.includeEndTime),
            startPattern: firstVal || existingCfg.startPattern || (detectedType === 'LINK' ? 'https://meet.google.com/room-{n}' : (detectedType === 'STATUS' ? 'Shortlisted' : 'Desk-101')),
            stepNumber: existingCfg.stepNumber || 1,
            startDate: (detectedType === 'DATE' && firstVal) ? firstVal : (existingCfg.startDate || new Date().toISOString().split('T')[0]),
            stepDays: existingCfg.stepDays || 1,
            fixedValue: firstVal || existingCfg.fixedValue || (detectedType === 'STATUS' ? 'Shortlisted' : '')
        });
    };

    // Delete custom tag
    const handleDeleteCustomTag = (tagKey) => {
        setCustomTags(prev => prev.filter(t => t.key !== tagKey));
        if (selectedDynamicTag === tagKey) {
            setSelectedDynamicTag('');
        }
    };

    // Reset customizations for a single recipient
    const handleClearRecipientOverrides = (recipientId) => {
        setRecipients(prev => prev.map(r => r.id === recipientId ? {
            ...r,
            customSubject: undefined,
            customBody: undefined,
            customAttachments: [],
            customHeaderTitle: undefined,
            customBadgeText: undefined,
            customFooterText: undefined
        } : r));
    };

    // Row-level attachment trigger
    const triggerRowAttachmentUpload = (recipientId) => {
        setActiveRowAttachmentTargetId(recipientId);
        rowAttachmentInputRef.current?.click();
    };

    const handleRowAttachmentFileChange = (e) => {
        const files = Array.from(e.target.files || []);
        if (files.length === 0 || !activeRowAttachmentTargetId) return;

        files.forEach(file => {
            const reader = new FileReader();
            reader.onload = () => {
                const base64Data = reader.result.split(',')[1];
                const formattedSize = file.size > 1024 * 1024
                    ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
                    : `${Math.round(file.size / 1024)} KB`;

                setRecipients(prev => prev.map(r => {
                    if (r.id !== activeRowAttachmentTargetId) return r;
                    const existing = r.customAttachments || [];
                    return {
                        ...r,
                        customAttachments: [
                            ...existing.filter(a => a.filename !== file.name),
                            {
                                filename: file.name,
                                size: file.size,
                                formattedSize,
                                contentType: file.type || 'application/octet-stream',
                                content: base64Data,
                                isBase64: true
                            }
                        ]
                    };
                }));
            };
            reader.readAsDataURL(file);
        });

        if (rowAttachmentInputRef.current) rowAttachmentInputRef.current.value = '';
        setActiveRowAttachmentTargetId(null);
    };

    // Download ready-to-fill CSV template
    const handleDownloadCsvTemplate = () => {
        const headers = ['Email', 'Full_Name', 'Subject', 'Custom_Message', 'Meeting_Time', 'Special_Link'];
        const sampleRows = [
            ['alex.mercer@example.com', 'Alex Mercer', 'Round 2 Interview Details for Alex', 'Hi Alex, your interview has been scheduled. Please find the guidelines attached.', '10:00 AM EST', 'https://meet.google.com/abc-defg-hij'],
            ['sarah.connor@example.com', 'Sarah Connor', 'Round 2 Interview Details for Sarah', 'Hi Sarah, your interview has been scheduled. Please find the guidelines attached.', '11:30 AM EST', 'https://meet.google.com/klm-nopq-rst']
        ];
        const csvContent = [headers.join(','), ...sampleRows.map(r => r.map(cell => `"${cell}"`).join(','))].join('\n');
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.setAttribute('download', 'campaign_recipients_template.csv');
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    // Insert Tag into Compose Modal Target (subject, body, or header)
    const insertTagIntoComposer = (tag, target = 'body') => {
        if (target === 'header') {
            setComposeModal(prev => ({
                ...prev,
                headerTitle: (prev.headerTitle ? prev.headerTitle + ' ' : '') + tag
            }));
            return;
        }

        if (target === 'subject') {
            setComposeModal(prev => ({
                ...prev,
                subject: (prev.subject ? prev.subject + ' ' : '') + tag
            }));
            return;
        }

        if (!composeTextareaRef.current) {
            setComposeModal(prev => ({ ...prev, messageBody: prev.messageBody + ' ' + tag }));
            return;
        }
        const start = composeTextareaRef.current.selectionStart;
        const end = composeTextareaRef.current.selectionEnd;
        const text = composeTextareaRef.current.value;
        const newText = text.substring(0, start) + ' ' + tag + ' ' + text.substring(end);

        setComposeModal(prev => ({ ...prev, messageBody: newText }));

        setTimeout(() => {
            if (composeTextareaRef.current) {
                composeTextareaRef.current.focus();
                composeTextareaRef.current.selectionStart = composeTextareaRef.current.selectionEnd = start + tag.length + 1;
            }
        }, 30);
    };

    // Live preview inside Compose Modal
    const modalLivePreview = useMemo(() => {
        if (!composeModal.isOpen) return null;

        // Pick sample recipient to simulate
        let sample = null;
        if (composeModal.targetType === 'INDIVIDUAL') {
            sample = recipients.find(r => r.id === composeModal.targetId);
        } else if (composeModal.targetType === 'GROUP') {
            const groupRecs = recipients.filter(r => r.groupId === composeModal.targetId);
            sample = groupRecs[composeModal.previewRecipientIndex] || recipients[0];
        } else {
            sample = recipients[0];
        }

        if (!sample) {
            sample = {
                name: profile?.full_name || 'Alex Mercer',
                first_name: (profile?.full_name || 'Alex').split(' ')[0],
                email: profile?.email || 'alex@example.com'
            };
        }

        const interpolatedSubject = interpolateVariables(composeModal.subject, sample) || '(No Subject)';
        const interpolatedBody = interpolateVariables(composeModal.messageBody, sample) || '';
        const interpolatedHeader = interpolateVariables(composeModal.headerTitle || 'AWS Cloud Community', sample);
        const interpolatedBadge = interpolateVariables(composeModal.badgeText || 'AWS SBG DDU', sample);
        const interpolatedFooter = interpolateVariables(composeModal.footerText || 'AWS Student Builder Group • Dharmsinh Desai University', sample);
        const themeConfig = THEME_PRESETS[composeModal.themeKey] || THEME_PRESETS.aws;

        const html = buildMinimalistEmailHtml({
            title: interpolatedSubject,
            preheader: interpolatedSubject,
            rawBody: interpolatedBody,
            header: {
                enabled: true,
                style: 'accent_bar',
                title: interpolatedHeader,
                badgeText: interpolatedBadge
            },
            footer: {
                enabled: true,
                style: 'minimal_line',
                customText: interpolatedFooter,
                showUnsubscribe: true
            },
            theme: themeConfig,
            button: { enabled: false },
            attachments: composeModal.attachments
        });

        return { sample, interpolatedSubject, interpolatedBody, html };
    }, [composeModal, recipients, profile]);

    // Handle File Attachment in Composer Modal
    const handleComposerAttachmentUpload = (e) => {
        const files = Array.from(e.target.files || []);
        if (files.length === 0) return;

        files.forEach(file => {
            const reader = new FileReader();
            reader.onload = () => {
                const base64Data = reader.result.split(',')[1];
                const formattedSize = file.size > 1024 * 1024
                    ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
                    : `${Math.round(file.size / 1024)} KB`;

                setComposeModal(prev => ({
                    ...prev,
                    attachments: [
                        ...prev.attachments.filter(a => a.filename !== file.name),
                        {
                            filename: file.name,
                            size: file.size,
                            formattedSize,
                            contentType: file.type || 'application/octet-stream',
                            content: base64Data,
                            isBase64: true
                        }
                    ]
                }));
            };
            reader.readAsDataURL(file);
        });

        if (composeAttachmentInputRef.current) composeAttachmentInputRef.current.value = '';
    };

    // ─────────────────────────────────────────────────────────────
    // 3. Recipient Import Logic
    // ─────────────────────────────────────────────────────────────
    const handleFileUpload = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;

        setUploadedFileName(file.name);
        const reader = new FileReader();

        reader.onload = (evt) => {
            try {
                const bstr = evt.target.result;
                const wb = xlsx.read(bstr, { type: 'binary' });
                const wsname = wb.SheetNames[0];
                const ws = wb.Sheets[wsname];
                const data = xlsx.utils.sheet_to_json(ws);

                if (!data || data.length === 0) {
                    alert('Uploaded file contains no data rows.');
                    return;
                }

                const cols = Object.keys(data[0] || {});
                setUploadedColumns(cols);
                setUploadedRawData(data);

                const detectedEmail = cols.find(c => /email|mail/i.test(c)) || cols[0];
                const detectedName = cols.find(c => /name|attendee|candidate/i.test(c)) || '';
                const detectedSub = cols.find(c => /subject|title|topic/i.test(c)) || '';
                const detectedBody = cols.find(c => /body|message|notes|details|content/i.test(c)) || '';
                setEmailCol(detectedEmail);
                setNameCol(detectedName);
                setSubjectCol(detectedSub);
                setBodyCol(detectedBody);
            } catch (err) {
                alert(`File parse error: ${err.message}`);
            }
        };
        reader.readAsBinaryString(file);
    };

    const confirmImport = () => {
        let imported = [];

        if (importTab === 'UPLOAD') {
            imported = uploadedRawData.map((row, idx) => {
                const rawEmail = String(row[emailCol] || '').trim();
                const rawName = nameCol ? String(row[nameCol] || '').trim() : '';
                const derivedName = rawName || (rawEmail ? extractNameFromEmail(rawEmail) : '') || `Candidate #${idx + 1}`;
                const customSubject = (subjectCol && row[subjectCol]) ? String(row[subjectCol]).trim() : undefined;
                const customBody = (bodyCol && row[bodyCol]) ? String(row[bodyCol]).trim() : undefined;
                return {
                    ...row,
                    id: `rec_${Date.now()}_${idx}`,
                    email: rawEmail,
                    name: derivedName,
                    first_name: derivedName.split(' ')[0],
                    groupId: groups[0]?.id || 'group_1',
                    customSubject,
                    customBody
                };
            });
        } else if (importTab === 'MEMBERS') {
            imported = dbMembers.map((m, idx) => ({
                ...m,
                id: `rec_mem_${m.id || idx}`,
                email: m.email,
                name: m.name || m.full_name || extractNameFromEmail(m.email) || 'Member',
                first_name: (m.name || m.full_name || extractNameFromEmail(m.email) || 'Member').split(' ')[0],
                groupId: groups[0]?.id || 'group_1'
            }));
        } else if (importTab === 'EVENTS') {
            const currentEvent = dbEvents.find(e => e.id === selectedEventId);
            imported = eventAttendees.map((a, idx) => ({
                ...a,
                id: `rec_evt_${idx}`,
                email: a.email,
                name: a.name || a.full_name || extractNameFromEmail(a.email) || 'Attendee',
                first_name: (a.name || a.full_name || extractNameFromEmail(a.email) || 'Attendee').split(' ')[0],
                event_name: currentEvent?.title || 'AWS Event',
                groupId: groups[0]?.id || 'group_1'
            }));
        } else if (importTab === 'MANUAL') {
            const raw = manualEmailsText
                .split(/[\n,;]+/)
                .map(s => s.trim())
                .filter(s => s && s.includes('@'));
            imported = raw.map((em, idx) => {
                const derivedName = extractNameFromEmail(em);
                return {
                    id: `rec_man_${idx}`,
                    email: em,
                    name: derivedName || em.split('@')[0],
                    first_name: (derivedName || em.split('@')[0]).split(' ')[0],
                    groupId: groups[0]?.id || 'group_1'
                };
            });
        }

        imported = imported.filter(r => r.email && r.email.includes('@'));

        // Deduplicate
        const seen = new Set();
        const finalRecs = [];
        for (const r of imported) {
            const lc = r.email.toLowerCase().trim();
            if (!seen.has(lc)) {
                seen.add(lc);
                finalRecs.push(r);
            }
        }

        // Automatically populate dynamic step values for all custom tags that have generator configs
        const populated = finalRecs.map((r, idx) => {
            let updated = { ...r };
            customTags.forEach(ct => {
                if (ct.type && ct.config && !getRecipientDynamicValue(updated, ct.key)) {
                    updated = setRecipientDynamicValue(updated, ct.key, computeDynamicValue(ct.type, ct.config, idx));
                }
            });
            return updated;
        });

        setRecipients(populated);
        setImportModalOpen(false);
    };

    // ─────────────────────────────────────────────────────────────
    // 4. Group Splitting (e.g. 50 into 5 groups of 10)
    // ─────────────────────────────────────────────────────────────
    const handleSplitRecipients = () => {
        if (recipients.length === 0) return;

        let newGroups = [];
        let assignments = [];

        if (splitStrategy === 'EQUAL') {
            const numG = Math.max(1, parseInt(splitNumGroups) || 1);
            const perGroup = Math.ceil(recipients.length / numG);

            for (let i = 0; i < numG; i++) {
                const gId = `group_${i + 1}`;
                const gName = `Group ${i + 1}`;
                newGroups.push(createNewGroup(gId, gName, `Update for ${gName}`, DEFAULT_BODY));
            }

            assignments = recipients.map((r, idx) => {
                const gIndex = Math.min(Math.floor(idx / perGroup), numG - 1);
                return { ...r, groupId: newGroups[gIndex].id };
            });
        } else {
            // Custom counts like "10, 40"
            const counts = splitCustomCounts.split(/[\s,]+/).map(n => parseInt(n)).filter(n => !isNaN(n) && n > 0);
            if (counts.length === 0) return;

            counts.forEach((c, idx) => {
                const gId = `group_${idx + 1}`;
                const gName = `Group ${idx + 1} (${c})`;
                newGroups.push(createNewGroup(gId, gName, `Update for Group ${idx + 1}`, DEFAULT_BODY));
            });

            assignments = recipients.map((r, idx) => {
                let cumulative = 0;
                let targetGId = newGroups[0].id;
                for (let i = 0; i < counts.length; i++) {
                    cumulative += counts[i];
                    if (idx < cumulative) {
                        targetGId = newGroups[i].id;
                        break;
                    }
                }
                return { ...r, groupId: targetGId };
            });
        }

        setGroups(newGroups);
        setRecipients(assignments);
        setActiveGroupId(newGroups[0].id);
        setSplitModalOpen(false);
    };

    // ─────────────────────────────────────────────────────────────
    // 5. Bulk Auto-Match PDFs
    // ─────────────────────────────────────────────────────────────
    const handleBulkFilesSelect = (e) => {
        const files = Array.from(e.target.files || []);
        if (files.length === 0) return;

        const promises = files.map(file => {
            return new Promise((resolve) => {
                const reader = new FileReader();
                reader.onload = () => {
                    const base64Data = reader.result.split(',')[1];
                    const formattedSize = file.size > 1024 * 1024
                        ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
                        : `${Math.round(file.size / 1024)} KB`;

                    const match = matchFileToRecipient(file.name, recipients);

                    resolve({
                        filename: file.name,
                        size: file.size,
                        formattedSize,
                        contentType: file.type || 'application/pdf',
                        content: base64Data,
                        isBase64: true,
                        matchedRecipientId: match.recipient?.id || ''
                    });
                };
                reader.readAsDataURL(file);
            });
        });

        Promise.all(promises).then(results => {
            setBulkFiles(results);
            setBulkMatchModalOpen(true);
        });

        if (bulkFileInputRef.current) bulkFileInputRef.current.value = '';
    };

    const confirmBulkFileMatches = () => {
        setRecipients(prev => prev.map(r => {
            const matchedFile = bulkFiles.find(f => f.matchedRecipientId === r.id);
            if (matchedFile) {
                return {
                    ...r,
                    customAttachments: [
                        {
                            filename: matchedFile.filename,
                            size: matchedFile.size,
                            formattedSize: matchedFile.formattedSize,
                            contentType: matchedFile.contentType,
                            content: matchedFile.content,
                            isBase64: true
                        }
                    ]
                };
            }
            return r;
        }));
        setBulkMatchModalOpen(false);
        setBulkFiles([]);
    };

    // ─────────────────────────────────────────────────────────────
    // 6. Test Email Send
    // ─────────────────────────────────────────────────────────────
    const handleSendTest = async () => {
        if (!testEmail || !testEmail.includes('@')) {
            alert('Please enter a valid test email address.');
            return;
        }

        setIsSendingTest(true);
        setTestResult(null);

        try {
            const sample = recipients[0] || {
                name: profile?.full_name || 'Alex Mercer',
                first_name: (profile?.full_name || 'Alex').split(' ')[0],
                email: testEmail
            };

            const effective = getEffectiveRecipientEmail(sample);

            const res = await fetch('/api/admin/campaigns', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    mode: 'test',
                    testEmail,
                    recipients: [{ ...sample, email: testEmail }],
                    subject: effective.rawSubject,
                    messageBody: effective.rawBody,
                    header: {
                        title: effective.headerTitle,
                        badgeText: effective.badgeText
                    },
                    footer: {
                        customText: effective.footerText
                    },
                    theme: THEME_PRESETS[effective.themeKey] || THEME_PRESETS.aws,
                    attachments: effective.attachments
                })
            });

            let data;
            const contentType = res.headers.get('content-type') || '';
            if (contentType.includes('application/json')) {
                data = await res.json();
            } else {
                const text = await res.text();
                data = { error: res.status === 413 ? 'Attachment is too large for serverless limit (413). Try a file under 2MB.' : (text || `Server error (${res.status})`) };
            }

            if (!res.ok) throw new Error(data.error || 'Failed to dispatch test');

            setTestResult({ success: true, message: `Test email sent to ${testEmail}!` });
        } catch (err) {
            setTestResult({ success: false, error: err.message });
        } finally {
            setIsSendingTest(false);
        }
    };

    // Helper: Slices a batch into smaller recipient chunks to ensure each request payload
    // remains comfortably under 750KB and never triggers HTTP 413 (Content Too Large) on Nginx or timeouts.
    const sliceBatchByPayload = (batch) => {
        const hasAttachments = (batch.attachments && batch.attachments.length > 0) ||
            batch.recipients.some(r => r.customAttachments && r.customAttachments.length > 0);

        // Keep chunks strictly under 750KB so they fit inside Nginx's default 1MB (client_max_body_size) limit
        const maxChunkBytes = 750 * 1024;
        const maxCount = hasAttachments ? 4 : 15;

        const baseAttachmentsBytes = (batch.attachments || []).reduce((acc, att) => {
            return acc + (att.content ? att.content.length : (att.size || 0));
        }, 0);

        const chunks = [];
        let currentChunk = [];
        let currentBytes = baseAttachmentsBytes;

        for (const r of batch.recipients) {
            const rAttachmentsBytes = (r.customAttachments || []).reduce((acc, att) => {
                return acc + (att.content ? att.content.length : (att.size || 0));
            }, 0);

            // Estimate JSON overhead for recipient record properties
            const rEstimatedBytes = rAttachmentsBytes + 1024;

            if (currentChunk.length > 0 && (currentBytes + rEstimatedBytes > maxChunkBytes || currentChunk.length >= maxCount)) {
                chunks.push(currentChunk);
                currentChunk = [r];
                currentBytes = baseAttachmentsBytes + rEstimatedBytes;
            } else {
                currentChunk.push(r);
                currentBytes += rEstimatedBytes;
            }
        }

        if (currentChunk.length > 0) {
            chunks.push(currentChunk);
        }

        return chunks;
    };

    // ─────────────────────────────────────────────────────────────
    // 7. Broadcast Campaign Dispatch (Chunked & Resilient)
    // ─────────────────────────────────────────────────────────────
    const handleBroadcast = async () => {
        if (recipients.length === 0) return;

        setIsBroadcasting(true);
        setBroadcastResult(null);
        setBroadcastProgress({
            sent: 0,
            failed: 0,
            total: recipients.length,
            currentChunk: 0,
            totalChunks: 0,
            statusText: 'Preparing batches...'
        });

        try {
            let batchesPayload = [];

            if (campaignMode === 'GROUPS') {
                batchesPayload = groups.map(grp => {
                    const groupRecs = recipients.filter(r => r.groupId === grp.id).map(r => ({
                        ...r,
                        customSubject: r.customSubject || undefined,
                        customBody: r.customBody || undefined,
                        customAttachments: r.customAttachments || undefined,
                        customHeaderTitle: r.customHeaderTitle || undefined,
                        customBadgeText: r.customBadgeText || undefined,
                        customFooterText: r.customFooterText || undefined
                    }));

                    return {
                        id: grp.id,
                        name: grp.name,
                        recipients: groupRecs,
                        subject: grp.subject,
                        messageBody: grp.messageBody,
                        attachments: grp.attachments,
                        header: {
                            title: grp.headerTitle || 'AWS Cloud Community',
                            badgeText: grp.badgeText || 'AWS SBG DDU'
                        },
                        footer: {
                            customText: grp.footerText || 'AWS Student Builder Group • Dharmsinh Desai University'
                        },
                        theme: THEME_PRESETS[grp.themeKey] || THEME_PRESETS.aws
                    };
                }).filter(b => b.recipients.length > 0);
            } else {
                batchesPayload = [{
                    id: 'individual_campaign',
                    name: 'Personalized Campaign',
                    recipients: recipients.map(r => ({
                        ...r,
                        customSubject: r.customSubject || undefined,
                        customBody: r.customBody || undefined,
                        customAttachments: r.customAttachments || undefined,
                        customHeaderTitle: r.customHeaderTitle || undefined,
                        customBadgeText: r.customBadgeText || undefined,
                        customFooterText: r.customFooterText || undefined
                    })),
                    subject: baseTemplate.subject,
                    messageBody: baseTemplate.messageBody,
                    attachments: baseTemplate.attachments,
                    header: {
                        title: baseTemplate.headerTitle || 'AWS Cloud Community',
                        badgeText: baseTemplate.badgeText || 'AWS SBG DDU'
                    },
                    footer: {
                        customText: baseTemplate.footerText || 'AWS Student Builder Group • Dharmsinh Desai University'
                    },
                    theme: THEME_PRESETS[baseTemplate.themeKey] || THEME_PRESETS.aws
                }];
            }

            // Slice batches into safe payload micro-chunks to avoid HTTP 413 Payload Too Large
            // and server timeouts when dealing with 50+ recipients and PDF attachments.
            const requestSubBatches = [];
            for (const batch of batchesPayload) {
                const chunksOfRecs = sliceBatchByPayload(batch);
                chunksOfRecs.forEach((chunkRecs, idx) => {
                    requestSubBatches.push({
                        ...batch,
                        recipients: chunkRecs,
                        subBatchIndex: idx + 1,
                        totalSubBatches: chunksOfRecs.length
                    });
                });
            }

            const totalChunks = requestSubBatches.length;
            let totalSent = 0;
            let totalFailed = 0;
            const accumulatedErrors = [];
            const combinedBatchesResults = [];

            for (let i = 0; i < totalChunks; i++) {
                const currentSubBatch = requestSubBatches[i];
                const chunkRecipientsCount = currentSubBatch.recipients.length;

                setBroadcastProgress({
                    sent: totalSent,
                    failed: totalFailed,
                    total: recipients.length,
                    currentChunk: i + 1,
                    totalChunks,
                    statusText: `Sending batch ${i + 1} of ${totalChunks} (${chunkRecipientsCount} recipients)...`
                });

                let res;
                try {
                    res = await fetch('/api/admin/campaigns', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            mode: 'broadcast',
                            batches: [currentSubBatch]
                        })
                    });
                } catch (networkErr) {
                    totalFailed += chunkRecipientsCount;
                    accumulatedErrors.push({
                        email: currentSubBatch.recipients.map(r => r.email).slice(0, 3).join(', ') + (chunkRecipientsCount > 3 ? '...' : ''),
                        batch: currentSubBatch.name,
                        error: 'Network connection failed: ' + networkErr.message
                    });
                    continue;
                }

                let data = null;
                const contentType = res.headers.get('content-type') || '';
                if (contentType.includes('application/json')) {
                    try {
                        data = await res.json();
                    } catch (jsonErr) {
                        data = { error: 'Invalid JSON response from server' };
                    }
                } else {
                    const text = await res.text();
                    data = { error: res.status === 413 ? 'Payload too large (413). Try smaller attachments.' : (text || `Server error (${res.status})`) };
                }

                if (!res.ok) {
                    const errMsg = data?.error || `Chunk ${i + 1} dispatch failed (${res.status})`;
                    totalFailed += chunkRecipientsCount;
                    accumulatedErrors.push({
                        email: currentSubBatch.recipients.map(r => r.email).slice(0, 3).join(', ') + (chunkRecipientsCount > 3 ? '...' : ''),
                        batch: currentSubBatch.name,
                        error: errMsg
                    });
                } else {
                    totalSent += data?.sentCount || 0;
                    totalFailed += data?.failedCount || 0;
                    if (Array.isArray(data?.errors)) {
                        accumulatedErrors.push(...data.errors);
                    }
                    if (Array.isArray(data?.batchesResults)) {
                        combinedBatchesResults.push(...data.batchesResults);
                    }
                }

                // Small pause between chunks to keep SMTP transporter healthy
                if (i < totalChunks - 1) {
                    await new Promise(r => setTimeout(r, 200));
                }
            }

            setBroadcastResult({
                success: totalSent > 0 || totalFailed === 0,
                total: recipients.length,
                sent: totalSent,
                failed: totalFailed,
                batches: combinedBatchesResults,
                errors: accumulatedErrors
            });
        } catch (err) {
            setBroadcastResult({ success: false, error: err.message });
        } finally {
            setIsBroadcasting(false);
            setBroadcastProgress(prev => ({ ...prev, statusText: '' }));
        }
    };

    // Helper for file type icons
    const getFileIcon = (mime = '', name = '') => {
        if (mime.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif|svg)$/i.test(name)) return <ImageIcon size={14} className="text-emerald-400" />;
        if (mime.startsWith('video/') || /\.(mp4|mov|webm)$/i.test(name)) return <Video size={14} className="text-purple-400" />;
        if (mime.includes('pdf') || /\.pdf$/i.test(name)) return <FileText size={14} className="text-rose-400" />;
        return <Paperclip size={14} className="text-sky-400" />;
    };

    return (
        <div className="space-y-6 pb-20 max-w-7xl mx-auto">

            {/* Hidden Input for Bulk Files Matcher */}
            <input
                ref={bulkFileInputRef}
                type="file"
                multiple
                accept=".pdf, .png, .jpg, .jpeg, .docx, .zip"
                onChange={handleBulkFilesSelect}
                className="hidden"
            />

            {/* Hidden Input for Row-level File Attachment (Spreadsheet Mode) */}
            <input
                ref={rowAttachmentInputRef}
                type="file"
                multiple
                accept=".pdf, .png, .jpg, .jpeg, .docx, .zip"
                onChange={handleRowAttachmentFileChange}
                className="hidden"
            />

            {/* ══════════════════════════════════════════════════════
                1. EXECUTIVE MINIMALIST HEADER & DISPATCH CONTROLS
            ══════════════════════════════════════════════════════ */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-white/10">
                <div>
                    <div className="flex items-center gap-2 mb-1">
                        <span className="text-[10px] font-black uppercase tracking-[0.25em] text-brand-cyan">
                            AWS Studio • Dispatch Engine
                        </span>
                        {recipients.length > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[10px] font-mono font-bold flex items-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                {recipients.length} Candidates Loaded
                            </span>
                        )}
                    </div>
                    <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight flex items-center gap-2.5">
                        <Mail className="text-brand-cyan" size={26} />
                        <span>Email Campaign Studio</span>
                    </h1>
                    <p className="text-slate-400 text-xs sm:text-sm mt-0.5">
                        Enterprise dispatch studio with multi-type dynamic tags, sequence generation, and live email preview.
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 self-start lg:self-auto">
                    {/* Mode Toggle: Groups vs Individual */}
                    <div className="flex p-1 bg-white/5 rounded-xl border border-white/10 text-xs font-bold backdrop-blur-md">
                        <button
                            type="button"
                            onClick={() => setCampaignMode('GROUPS')}
                            className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${campaignMode === 'GROUPS'
                                    ? 'bg-brand-cyan text-brand-dark font-black shadow-xs'
                                    : 'text-white/60 hover:text-white'
                                }`}
                        >
                            <Layers size={13} />
                            <span>Groups Mode</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setCampaignMode('INDIVIDUAL')}
                            className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${campaignMode === 'INDIVIDUAL'
                                    ? 'bg-brand-cyan text-brand-dark font-black shadow-xs'
                                    : 'text-white/60 hover:text-white'
                                }`}
                        >
                            <Users size={13} />
                            <span>Individual Mode</span>
                        </button>
                    </div>

                    {/* Add Custom Dynamic Tag Button */}
                    <button
                        type="button"
                        onClick={() => setCreateTagModalOpen(true)}
                        className="px-3.5 py-2 rounded-xl bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/30 text-purple-300 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-xs"
                        title="Create a new dynamic tag column with automated sequence generation"
                    >
                        <Plus size={13} className="text-purple-300" />
                        <span>+ Dynamic Tag</span>
                    </button>

                    {/* Import Recipients Button */}
                    <button
                        type="button"
                        onClick={() => setImportModalOpen(true)}
                        className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
                    >
                        <Upload size={14} className="text-brand-cyan" />
                        <span>Import Sheet</span>
                    </button>

                    {/* Send Campaign Button */}
                    <button
                        type="button"
                        onClick={() => setBroadcastModalOpen(true)}
                        disabled={recipients.length === 0}
                        className="px-5 py-2 rounded-xl bg-gradient-to-r from-brand-aws to-brand-blue hover:opacity-95 disabled:opacity-40 text-white font-black text-xs sm:text-sm transition-all shadow-lg shadow-brand-aws/20 flex items-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                    >
                        <Send size={14} />
                        <span>Send Campaign ({recipients.length})</span>
                    </button>
                </div>
            </div>

            {/* Empty State vs Active Studio */}
            {recipients.length === 0 ? (
                <div className="glass-card bg-slate-900/40 border border-white/10 rounded-3xl p-12 text-center max-w-xl mx-auto my-12 shadow-2xl backdrop-blur-xl">
                    <div className="w-16 h-16 rounded-2xl bg-brand-cyan/10 border border-brand-cyan/20 flex items-center justify-center mx-auto mb-4 text-brand-cyan shadow-lg shadow-brand-cyan/10">
                        <Users size={30} />
                    </div>
                    <h3 className="text-xl font-black text-white mb-2">No Recipients Added Yet</h3>
                    <p className="text-xs text-slate-400 leading-relaxed mb-6 max-w-md mx-auto">
                        Import an Excel/CSV spreadsheet with custom columns, load members from the database, pull event attendees, or type emails to begin.
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-3">
                        <button
                            type="button"
                            onClick={() => setImportModalOpen(true)}
                            className="px-5 py-2.5 rounded-xl bg-brand-cyan text-brand-dark font-black text-xs inline-flex items-center gap-2 shadow-lg shadow-brand-cyan/20 hover:opacity-95 cursor-pointer transition-all"
                        >
                            <Upload size={14} />
                            <span>Add / Import Recipients</span>
                        </button>
                        <button
                            type="button"
                            onClick={handleDownloadCsvTemplate}
                            className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white font-bold text-xs inline-flex items-center gap-2 cursor-pointer transition-all"
                        >
                            <Download size={13} className="text-brand-cyan" />
                            <span>Download Template CSV</span>
                        </button>
                    </div>
                </div>
            ) : (
                <>
                    {/* ══════════════════════════════════════════════════════
                        2. STREAMLINED CAMPAIGN RIBBON (Single-Tier, Non-Cluttered)
                    ══════════════════════════════════════════════════════ */}
                    {campaignMode === 'GROUPS' ? (
                        <div className="glass-card bg-slate-900/40 border border-white/10 rounded-2xl p-4 shadow-xl backdrop-blur-xl flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                            {/* Left: Group Tabs Strip */}
                            <div className="flex flex-wrap items-center gap-2">
                                <div className="flex items-center gap-1.5 text-xs font-black uppercase text-white/70 mr-1">
                                    <Layers size={14} className="text-brand-cyan" />
                                    <span>Groups:</span>
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5">
                                    {groups.map(grp => {
                                        const isSelected = grp.id === activeGroupId;
                                        const count = recipients.filter(r => r.groupId === grp.id).length;
                                        return (
                                            <button
                                                key={grp.id}
                                                type="button"
                                                onClick={() => setActiveGroupId(grp.id)}
                                                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                                                    isSelected
                                                        ? 'bg-brand-cyan text-brand-dark shadow-md shadow-brand-cyan/20 ring-1 ring-brand-cyan/50 font-black'
                                                        : 'bg-white/5 hover:bg-white/10 text-white/80 border border-white/10'
                                                }`}
                                            >
                                                <span>{grp.name}</span>
                                                <span className={`px-1.5 py-0.2 rounded-md font-mono text-[10px] ${isSelected ? 'bg-brand-dark/20 text-brand-dark font-black' : 'bg-white/10 text-white/60'}`}>
                                                    {count}
                                                </span>
                                            </button>
                                        );
                                    })}

                                    <button
                                        type="button"
                                        onClick={() => {
                                            const newId = `group_${groups.length + 1}`;
                                            const newName = `Group ${groups.length + 1}`;
                                            const newGrp = createNewGroup(newId, newName);
                                            setGroups(prev => [...prev, newGrp]);
                                            setActiveGroupId(newId);
                                        }}
                                        className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/70 hover:text-white border border-white/10 text-xs font-bold flex items-center gap-1 cursor-pointer transition-all"
                                        title="Add a new audience group"
                                    >
                                        <Plus size={12} className="text-brand-cyan" />
                                        <span>Add Group</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setSplitModalOpen(true)}
                                        className="px-2.5 py-1.5 rounded-xl bg-purple-500/10 hover:bg-purple-500/20 text-purple-300 border border-purple-500/20 text-xs font-bold flex items-center gap-1 cursor-pointer transition-all"
                                        title="Split all recipients into balanced or custom groups"
                                    >
                                        <Split size={12} />
                                        <span>Split</span>
                                    </button>
                                </div>
                            </div>

                            {/* Right: Active Group Configuration Summary & Direct Edit Button */}
                            <div className="flex flex-wrap items-center justify-between lg:justify-end gap-3 pt-3 lg:pt-0 border-t lg:border-t-0 border-white/5">
                                <div className="text-xs text-slate-300 flex items-center gap-2.5 truncate max-w-md">
                                    <span className="font-bold text-white shrink-0">{activeGroup.name}:</span>
                                    <span className="truncate text-slate-400 font-mono text-[11px] max-w-[200px]" title={activeGroup.subject}>
                                        {activeGroup.subject || '(No subject)'}
                                    </span>
                                    <span className="text-white/30 hidden sm:inline">•</span>
                                    <span className="text-[11px] text-slate-400 shrink-0 hidden sm:inline">
                                        {activeGroup.attachments?.length || 0} files
                                    </span>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                        type="button"
                                        onClick={() => openGroupComposeModal(activeGroup)}
                                        className="px-3.5 py-1.5 rounded-xl bg-brand-cyan text-brand-dark font-black text-xs transition-all shadow-md shadow-brand-cyan/20 hover:opacity-95 flex items-center gap-1.5 cursor-pointer"
                                    >
                                        <Edit3 size={12} />
                                        <span>Edit {activeGroup.name} Email Template</span>
                                    </button>

                                    {groups.length > 1 && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (confirm(`Delete ${activeGroup.name}?`)) {
                                                    const remaining = groups.filter(g => g.id !== activeGroupId);
                                                    setGroups(remaining);
                                                    setActiveGroupId(remaining[0].id);
                                                    setRecipients(prev => prev.map(r => r.groupId === activeGroupId ? { ...r, groupId: remaining[0].id } : r));
                                                }
                                            }}
                                            className="p-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/20 transition-all cursor-pointer"
                                            title="Delete active group"
                                        >
                                            <Trash2 size={13} />
                                        </button>
                                    )}
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div className="glass-card bg-slate-900/40 border border-white/10 rounded-2xl p-4 shadow-xl backdrop-blur-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="flex items-center gap-3">
                                <div className="p-2 rounded-xl bg-brand-cyan/10 text-brand-cyan border border-brand-cyan/20">
                                    <Mail size={16} />
                                </div>
                                <div>
                                    <div className="text-xs font-black text-white">Default Base Template</div>
                                    <div className="text-[11px] text-slate-400 flex items-center gap-2 mt-0.5">
                                        <span className="truncate max-w-sm">{baseTemplate.subject}</span>
                                        <span>•</span>
                                        <span>{baseTemplate.attachments?.length || 0} files</span>
                                    </div>
                                </div>
                            </div>

                            <button
                                type="button"
                                onClick={openBaseComposeModal}
                                className="px-4 py-1.5 rounded-xl bg-brand-cyan text-brand-dark font-black text-xs transition-all shadow-md shadow-brand-cyan/20 hover:opacity-95 flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
                            >
                                <Edit3 size={12} />
                                <span>Edit Base Email Template</span>
                            </button>
                        </div>
                    )}

                    {/* ══════════════════════════════════════════════════════
                        3. AVAILABLE DYNAMIC TAGS (Click-to-Copy Reference Strip)
                    ══════════════════════════════════════════════════════ */}
                    <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="text-[11px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1 mr-1">
                                <Tags size={12} className="text-brand-cyan" />
                                <span>Variables (Click to copy):</span>
                            </span>

                            {availableTags.map(t => {
                                const customDef = customTags.find(ct => normalizeTagKey(ct.key) === normalizeTagKey(t.key));
                                const type = customDef?.type || detectColumnType(t.key);
                                const isCopied = copiedTag === t.tag;

                                return (
                                    <button
                                        key={t.key}
                                        type="button"
                                        onClick={() => {
                                            navigator.clipboard?.writeText(t.tag);
                                            setCopiedTag(t.tag);
                                            setTimeout(() => setCopiedTag(''), 1500);
                                        }}
                                        className={`px-2 py-0.5 rounded-lg text-[11px] font-mono font-bold transition-all flex items-center gap-1.5 border cursor-pointer ${
                                            isCopied
                                                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50'
                                                : 'bg-slate-900/60 hover:bg-white/10 text-slate-300 hover:text-white border-white/10'
                                        }`}
                                        title={`Click to copy ${t.tag} to clipboard`}
                                    >
                                        {renderTypeIcon(type, 10)}
                                        <span>{t.tag}</span>
                                        {isCopied && <Check size={10} className="text-emerald-400" />}
                                    </button>
                                );
                            })}
                        </div>

                        <button
                            type="button"
                            onClick={() => setCreateTagModalOpen(true)}
                            className="text-[11px] text-brand-cyan font-bold hover:underline flex items-center gap-1 cursor-pointer py-1"
                        >
                            <Plus size={11} />
                            <span>Add Tag / Column</span>
                        </button>
                    </div>

                    {/* ══════════════════════════════════════════════════════
                        4. RECIPIENTS MANAGEMENT DATA GRID (Multi-Column)
                    ══════════════════════════════════════════════════════ */}
                    <div className="space-y-4">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="flex items-center gap-2">
                                <h2 className="text-base font-black text-white flex items-center gap-2">
                                    <span>Audience & Dynamic Data Grid</span>
                                    <span className="text-xs bg-white/10 text-white/80 px-2.5 py-0.5 rounded-full font-bold">
                                        {filteredRecipients.length}
                                    </span>
                                </h2>
                                {dynamicColumns.length > 0 && (
                                    <span className="text-xs text-brand-cyan/70 font-mono hidden md:inline">
                                        ({dynamicColumns.length} dynamic columns)
                                    </span>
                                )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                                {/* Table View Mode Toggle */}
                                <div className="flex p-0.5 bg-white/5 rounded-xl border border-white/10 text-xs font-bold backdrop-blur-md">
                                    <button
                                        type="button"
                                        onClick={() => setTableViewMode('standard')}
                                        className={`px-2.5 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${tableViewMode === 'standard' ? 'bg-white/20 text-white font-black' : 'text-white/50 hover:text-white'}`}
                                        title="Standard table view"
                                    >
                                        <Table size={12} />
                                        <span>Standard</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setTableViewMode('spreadsheet')}
                                        className={`px-2.5 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${tableViewMode === 'spreadsheet' ? 'bg-brand-cyan text-brand-dark font-black shadow-xs' : 'text-white/50 hover:text-white'}`}
                                        title="Inline spreadsheet quick-edit grid for editing subjects, bodies, and files directly"
                                    >
                                        <Zap size={12} />
                                        <span>⚡ Quick-Edit Grid</span>
                                    </button>
                                </div>

                                <button
                                    type="button"
                                    onClick={() => bulkFileInputRef.current?.click()}
                                    className="px-3 py-1.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/20 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
                                    title="Auto-match uploaded PDFs to candidates based on name or email"
                                >
                                    <FileCheck size={13} />
                                    <span>Auto-Match PDFs</span>
                                </button>

                                {campaignMode === 'GROUPS' && groups.length > 1 && (
                                    <select
                                        value={activeGroupFilter}
                                        onChange={e => setActiveGroupFilter(e.target.value)}
                                        className="bg-slate-950/60 border border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-white font-bold outline-none cursor-pointer"
                                    >
                                        <option value="ALL">All Groups</option>
                                        {groups.map(g => (
                                            <option key={g.id} value={g.id}>{g.name}</option>
                                        ))}
                                    </select>
                                )}

                                <input
                                    type="text"
                                    value={tableSearch}
                                    onChange={e => setTableSearch(e.target.value)}
                                    placeholder="Search candidates or tags..."
                                    className="bg-slate-950/60 border border-white/10 hover:border-white/20 focus:border-brand-cyan/60 focus:ring-1 focus:ring-brand-cyan/30 rounded-xl px-3 py-1.5 text-xs text-white placeholder-white/30 outline-none w-44 transition-all"
                                />
                            </div>
                        </div>

                        {/* Bulk Selection Bar */}
                        {selectedRecipientIds.size > 0 && (
                            <div className="bg-brand-cyan/10 border border-brand-cyan/30 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2.5 text-xs shadow-lg backdrop-blur-md">
                                <div className="flex items-center gap-2">
                                    <span className="font-black text-brand-dark bg-brand-cyan px-2.5 py-0.5 rounded-lg text-xs">
                                        {selectedRecipientIds.size} Selected
                                    </span>
                                    <span className="text-white/70 text-[11px] hidden sm:inline">Bulk Actions:</span>
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                    {/* Set Dynamic Tag for Selected */}
                                    <button
                                        type="button"
                                        onClick={() => openStepGenerator(activeDynamicTag, 'SELECTED')}
                                        className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-purple-500/30 to-brand-cyan/30 hover:from-purple-500/40 hover:to-brand-cyan/40 text-brand-cyan font-bold border border-brand-cyan/40 flex items-center gap-1.5 transition-all cursor-pointer shadow-xs"
                                        title={`Set type & step values for {{${activeDynamicTag}}} across ${selectedRecipientIds.size} selected candidates`}
                                    >
                                        <Zap size={13} className="text-brand-cyan" />
                                        <span>⚡ Auto-Fill {`{{${activeDynamicTag}}}`}</span>
                                    </button>

                                    {/* Set Subject for all selected */}
                                    <button
                                        type="button"
                                        onClick={() => setBulkActionModal({
                                            isOpen: true,
                                            actionType: 'SUBJECT',
                                            tagKey: '',
                                            value: '',
                                            files: []
                                        })}
                                        className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white font-bold border border-white/10 flex items-center gap-1.5 transition-all cursor-pointer"
                                        title="Apply a subject pattern to all selected candidates"
                                    >
                                        <Edit3 size={12} className="text-brand-cyan" />
                                        <span>Set Subject</span>
                                    </button>

                                    {/* Set Body for all selected */}
                                    <button
                                        type="button"
                                        onClick={() => setBulkActionModal({
                                            isOpen: true,
                                            actionType: 'BODY',
                                            tagKey: '',
                                            value: '',
                                            files: []
                                        })}
                                        className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white font-bold border border-white/10 flex items-center gap-1.5 transition-all cursor-pointer"
                                        title="Apply a message body pattern to all selected candidates"
                                    >
                                        <FileText size={12} className="text-brand-cyan" />
                                        <span>Set Body</span>
                                    </button>

                                    {/* Attach File for all selected */}
                                    <button
                                        type="button"
                                        onClick={() => setBulkActionModal({
                                            isOpen: true,
                                            actionType: 'ATTACHMENT',
                                            tagKey: '',
                                            value: '',
                                            files: []
                                        })}
                                        className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white font-bold border border-white/10 flex items-center gap-1.5 transition-all cursor-pointer"
                                        title="Attach files to all selected candidates"
                                    >
                                        <Paperclip size={12} className="text-emerald-400" />
                                        <span>Attach Files</span>
                                    </button>

                                    {/* Move to Group (if GROUPS mode) */}
                                    {campaignMode === 'GROUPS' && (
                                        <select
                                            onChange={e => {
                                                if (!e.target.value) return;
                                                const targetG = e.target.value;
                                                setRecipients(prev => prev.map(r => selectedRecipientIds.has(r.id) ? { ...r, groupId: targetG } : r));
                                                e.target.value = '';
                                            }}
                                            defaultValue=""
                                            className="bg-slate-900 text-white border border-white/20 font-bold text-xs px-2.5 py-1.5 rounded-lg outline-none cursor-pointer"
                                        >
                                            <option value="" disabled>Move to Group...</option>
                                            {groups.map(g => (
                                                <option key={g.id} value={g.id}>{g.name}</option>
                                            ))}
                                        </select>
                                    )}

                                    {/* Reset to Default */}
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setRecipients(prev => prev.map(r => selectedRecipientIds.has(r.id) ? {
                                                ...r,
                                                customSubject: undefined,
                                                customBody: undefined,
                                                customAttachments: []
                                            } : r));
                                        }}
                                        className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/70 hover:text-white border border-white/10 flex items-center gap-1 cursor-pointer"
                                        title="Reset selected to inherit group/base defaults"
                                    >
                                        <RotateCcw size={12} />
                                        <span>Reset</span>
                                    </button>

                                    {/* Delete Selected */}
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setRecipients(prev => prev.filter(r => !selectedRecipientIds.has(r.id)));
                                            setSelectedRecipientIds(new Set());
                                        }}
                                        className="px-2.5 py-1.5 rounded-lg bg-rose-500/20 text-rose-300 font-bold hover:bg-rose-500/30 border border-rose-500/30 cursor-pointer"
                                    >
                                        Delete
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setSelectedRecipientIds(new Set())}
                                        className="p-1 rounded-md text-white/50 hover:text-white cursor-pointer"
                                    >
                                        <X size={14} />
                                    </button>
                                </div>
                            </div>
                        )}

                        {/* Enterprise Data Grid Table */}
                        <div className="glass-card bg-slate-900/30 border border-white/10 rounded-2xl overflow-hidden backdrop-blur-xl shadow-xl overflow-x-auto">
                            <table className="w-full text-left text-xs">
                                <thead className="bg-slate-950/70 border-b border-white/10 text-slate-400 font-mono text-[10px] uppercase tracking-wider sticky top-0 backdrop-blur-md z-10">
                                    <tr>
                                        <th className="p-3 w-10">
                                            <input
                                                type="checkbox"
                                                checked={
                                                    filteredRecipients.length > 0 &&
                                                    filteredRecipients.every(r => selectedRecipientIds.has(r.id))
                                                }
                                                onChange={e => {
                                                    if (e.target.checked) setSelectedRecipientIds(new Set(filteredRecipients.map(r => r.id)));
                                                    else setSelectedRecipientIds(new Set());
                                                }}
                                                className="rounded border-white/20 bg-white/5 text-brand-cyan"
                                            />
                                        </th>
                                        <th className="p-3 w-10">#</th>
                                        <th className="p-3 min-w-[170px]">Candidate</th>
                                        {tableViewMode === 'standard' && <th className="p-3">Email</th>}
                                        {campaignMode === 'GROUPS' && <th className="p-3 min-w-[110px]">Group</th>}

                                        {/* Multi-Column Dynamic Tags Headers */}
                                        {dynamicColumns.map(col => (
                                            <th key={col.key} className="p-3 min-w-[190px]">
                                                <div className="flex items-center justify-between gap-1.5">
                                                    <div className="flex items-center gap-1.5 min-w-0">
                                                        {renderTypeIcon(col.type, 11)}
                                                        <span className="font-bold text-white truncate text-[11px]" title={col.label}>
                                                            {col.label}
                                                        </span>
                                                        <span className="text-[9px] font-mono text-brand-cyan/70 shrink-0">
                                                            {col.tag}
                                                        </span>
                                                    </div>

                                                    <div className="flex items-center gap-1 shrink-0">
                                                        <button
                                                            type="button"
                                                            onClick={() => openStepGenerator(col.key, 'ALL')}
                                                            className="px-1.5 py-0.5 rounded bg-purple-500/20 hover:bg-purple-500/30 text-purple-300 border border-purple-500/40 text-[9px] font-bold flex items-center gap-0.5 cursor-pointer"
                                                            title={`Set step sequence for {{${col.key}}}`}
                                                        >
                                                            <Zap size={9} />
                                                            <span>Auto-Fill</span>
                                                        </button>
                                                        {col.isCustom && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleDeleteCustomTag(col.key)}
                                                                className="text-white/30 hover:text-rose-400 p-0.5 cursor-pointer transition-colors"
                                                                title={`Delete column {{${col.key}}}`}
                                                            >
                                                                <X size={11} />
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                            </th>
                                        ))}

                                        {/* Add Dynamic Column Button directly in header */}
                                        <th className="p-3 w-28 text-center border-l border-white/5">
                                            <button
                                                type="button"
                                                onClick={() => setCreateTagModalOpen(true)}
                                                className="px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-brand-cyan text-[10px] font-bold border border-white/10 flex items-center justify-center gap-1 w-full cursor-pointer transition-all"
                                                title="Add another dynamic column"
                                            >
                                                <Plus size={11} />
                                                <span>+ Column</span>
                                            </button>
                                        </th>

                                        <th className="p-3 min-w-[200px]">
                                            {tableViewMode === 'spreadsheet' ? 'Custom Subject (Inline Edit)' : 'Subject Preview'}
                                        </th>

                                        {tableViewMode === 'spreadsheet' && (
                                            <th className="p-3 min-w-[240px]">Custom Message Body (Inline Edit)</th>
                                        )}

                                        <th className="p-3 min-w-[140px]">Attachments</th>
                                        <th className="p-3 text-right min-w-[110px]">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-white/5">
                                    {filteredRecipients.map((r, i) => {
                                        const isSelected = selectedRecipientIds.has(r.id);
                                        const effective = getEffectiveRecipientEmail(r);

                                        if (tableViewMode === 'spreadsheet') {
                                            /* SPREADSHEET QUICK-EDIT ROW */
                                            return (
                                                <tr key={r.id} className={`hover:bg-white/[0.03] transition-colors ${isSelected ? 'bg-brand-cyan/[0.05]' : ''}`}>
                                                    <td className="p-3">
                                                        <input
                                                            type="checkbox"
                                                            checked={isSelected}
                                                            onChange={e => {
                                                                const next = new Set(selectedRecipientIds);
                                                                if (e.target.checked) next.add(r.id);
                                                                else next.delete(r.id);
                                                                setSelectedRecipientIds(next);
                                                            }}
                                                            className="rounded border-white/20 bg-white/5 text-brand-cyan"
                                                        />
                                                    </td>
                                                    <td className="p-3 font-mono text-slate-500">{i + 1}</td>
                                                    <td className="p-3">
                                                        <div className="font-bold text-white whitespace-nowrap">{r.name}</div>
                                                        <div className="font-mono text-brand-cyan text-[11px] truncate max-w-[140px]">{r.email}</div>
                                                    </td>

                                                    {campaignMode === 'GROUPS' && (
                                                        <td className="p-2">
                                                            <select
                                                                value={r.groupId || groups[0]?.id}
                                                                onChange={e => {
                                                                    const val = e.target.value;
                                                                    setRecipients(prev => prev.map(item => item.id === r.id ? { ...item, groupId: val } : item));
                                                                }}
                                                                className="bg-slate-950/60 border border-white/10 rounded-lg px-2 py-1 text-xs text-white font-bold outline-none focus:border-brand-cyan"
                                                            >
                                                                {groups.map(g => (
                                                                    <option key={g.id} value={g.id}>{g.name}</option>
                                                                ))}
                                                            </select>
                                                        </td>
                                                    )}

                                                    {/* Multi-Column Dynamic Cells (Inline Editable with Quick Fill Down) */}
                                                    {dynamicColumns.map(col => {
                                                        const val = getRecipientDynamicValue(r, col.key);
                                                        const isUrl = col.type === 'LINK' && /^https?:\/\//i.test(val);

                                                        return (
                                                            <td key={col.key} className="p-2">
                                                                <div className="relative flex items-center gap-1">
                                                                    <input
                                                                        type="text"
                                                                        value={val}
                                                                        placeholder={`Set ${col.label}...`}
                                                                        onChange={e => handleUpdateRecipientDynamicValue(r.id, col.key, e.target.value)}
                                                                        className={`w-full bg-slate-950/60 border rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-brand-cyan transition-all ${
                                                                            val.trim() !== ''
                                                                                ? 'border-brand-cyan/50 bg-brand-cyan/[0.04]'
                                                                                : 'border-white/10'
                                                                        } ${col.type === 'TIME' || col.type === 'NUMBER' ? 'font-mono' : ''}`}
                                                                    />
                                                                    {isUrl && (
                                                                        <a
                                                                            href={val}
                                                                            target="_blank"
                                                                            rel="noopener noreferrer"
                                                                            className="p-1 rounded bg-white/5 hover:bg-white/15 text-brand-cyan hover:text-white border border-white/10 shrink-0 transition-all"
                                                                            title="Open link in new tab"
                                                                        >
                                                                            <ExternalLink size={11} />
                                                                        </a>
                                                                    )}
                                                                    {val.trim() !== '' && i < filteredRecipients.length - 1 && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleQuickFillDown(i, col.key, val)}
                                                                            className="px-1.5 py-1 rounded bg-brand-cyan/15 hover:bg-brand-cyan/30 border border-brand-cyan/30 text-brand-cyan text-[10px] font-bold shrink-0 transition-all cursor-pointer flex items-center gap-0.5"
                                                                            title="Auto-fill sequence down for all subsequent candidates"
                                                                        >
                                                                            <Zap size={10} />
                                                                            <span className="hidden xl:inline">Fill &darr;</span>
                                                                        </button>
                                                                    )}
                                                                </div>
                                                            </td>
                                                        );
                                                    })}

                                                    {/* Empty Cell for Add Column Header Alignment */}
                                                    <td className="p-2 border-l border-white/5 text-center text-white/20">
                                                        •
                                                    </td>

                                                    {/* Inline Subject Input */}
                                                    <td className="p-2">
                                                        <input
                                                            type="text"
                                                            value={r.customSubject !== undefined ? r.customSubject : ''}
                                                            placeholder={`Inherits: ${effective?.rawSubject}`}
                                                            onChange={e => handleUpdateRecipientField(r.id, 'customSubject', e.target.value)}
                                                            className={`w-full bg-slate-950/60 border rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-brand-cyan transition-all ${
                                                                r.customSubject !== undefined && r.customSubject.trim() !== ''
                                                                    ? 'border-purple-500/60 bg-purple-500/10'
                                                                    : 'border-white/10'
                                                            }`}
                                                        />
                                                    </td>

                                                    {/* Inline Body Input */}
                                                    <td className="p-2">
                                                        <input
                                                            type="text"
                                                            value={r.customBody !== undefined ? r.customBody : ''}
                                                            placeholder={`Inherits: ${(effective?.rawBody || '').slice(0, 32).replace(/\n/g, ' ')}...`}
                                                            onChange={e => handleUpdateRecipientField(r.id, 'customBody', e.target.value)}
                                                            className={`w-full bg-slate-950/60 border rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-brand-cyan transition-all ${
                                                                r.customBody !== undefined && r.customBody.trim() !== ''
                                                                    ? 'border-purple-500/60 bg-purple-500/10'
                                                                    : 'border-white/10'
                                                            }`}
                                                        />
                                                    </td>

                                                    {/* Inline Attachments Cell */}
                                                    <td className="p-2">
                                                        <div className="flex flex-wrap items-center gap-1.5">
                                                            {(r.customAttachments && r.customAttachments.length > 0 ? r.customAttachments : effective.attachments).map((att, aIdx) => (
                                                                <span key={aIdx} className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-white/5 border border-white/10 text-white/80 flex items-center gap-1">
                                                                    {getFileIcon(att.contentType, att.filename)}
                                                                    <span className="truncate max-w-[70px]">{att.filename}</span>
                                                                    {r.customAttachments && r.customAttachments.length > 0 && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => {
                                                                                setRecipients(prev => prev.map(item => item.id === r.id ? {
                                                                                    ...item,
                                                                                    customAttachments: item.customAttachments.filter((_, idx) => idx !== aIdx)
                                                                                } : item));
                                                                            }}
                                                                            className="text-white/40 hover:text-rose-400 cursor-pointer"
                                                                        >
                                                                            <X size={10} />
                                                                        </button>
                                                                    )}
                                                                </span>
                                                            ))}

                                                            <button
                                                                type="button"
                                                                onClick={() => triggerRowAttachmentUpload(r.id)}
                                                                className="px-2 py-0.5 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-brand-cyan text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                                                                title="Attach file directly to this candidate"
                                                            >
                                                                <Plus size={11} />
                                                                <span>File</span>
                                                            </button>
                                                        </div>
                                                    </td>

                                                    {/* Row Actions */}
                                                    <td className="p-3 text-right">
                                                        <div className="flex items-center justify-end gap-1.5">
                                                            {effective?.isCustomized && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleClearRecipientOverrides(r.id)}
                                                                    className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/50 hover:text-white cursor-pointer"
                                                                    title="Reset to group/base default"
                                                                >
                                                                    <RotateCcw size={13} />
                                                                </button>
                                                            )}
                                                            <button
                                                                type="button"
                                                                onClick={() => openIndividualComposeModal(r)}
                                                                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/70 hover:text-white cursor-pointer"
                                                                title="Open in Full Composer Modal"
                                                            >
                                                                <Edit3 size={13} />
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => setPreviewModal({ isOpen: true, recipient: r, previewDevice: 'desktop', mode: 'visual' })}
                                                                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/70 hover:text-white cursor-pointer"
                                                                title="Preview final rendered email"
                                                            >
                                                                <Eye size={13} />
                                                            </button>
                                                        </div>
                                                    </td>
                                                </tr>
                                            );
                                        }

                                        /* STANDARD VIEW ROW */
                                        return (
                                            <tr key={r.id} className={`hover:bg-white/[0.03] transition-colors ${isSelected ? 'bg-brand-cyan/[0.05]' : ''}`}>
                                                <td className="p-3">
                                                    <input
                                                        type="checkbox"
                                                        checked={isSelected}
                                                        onChange={e => {
                                                            const next = new Set(selectedRecipientIds);
                                                            if (e.target.checked) next.add(r.id);
                                                            else next.delete(r.id);
                                                            setSelectedRecipientIds(next);
                                                        }}
                                                        className="rounded border-white/20 bg-white/5 text-brand-cyan"
                                                    />
                                                </td>
                                                <td className="p-3 font-mono text-slate-500">{i + 1}</td>
                                                <td className="p-3 font-bold text-white whitespace-nowrap">{r.name}</td>
                                                <td className="p-3 font-mono text-brand-cyan whitespace-nowrap">{r.email}</td>

                                                {campaignMode === 'GROUPS' && (
                                                    <td className="p-2">
                                                        <select
                                                            value={r.groupId || groups[0]?.id}
                                                            onChange={e => {
                                                                const val = e.target.value;
                                                                setRecipients(prev => prev.map(item => item.id === r.id ? { ...item, groupId: val } : item));
                                                            }}
                                                            className="bg-slate-950/60 border border-white/10 rounded-lg px-2 py-1 text-xs text-white font-bold outline-none focus:border-brand-cyan"
                                                        >
                                                            {groups.map(g => (
                                                                <option key={g.id} value={g.id}>{g.name}</option>
                                                            ))}
                                                        </select>
                                                    </td>
                                                )}

                                                {/* Multi-Column Dynamic Cells (Inline Editable in Standard View as well!) */}
                                                {dynamicColumns.map(col => {
                                                    const val = getRecipientDynamicValue(r, col.key);
                                                    const isUrl = col.type === 'LINK' && /^https?:\/\//i.test(val);

                                                    return (
                                                        <td key={col.key} className="p-2">
                                                            <div className="relative flex items-center gap-1">
                                                                <input
                                                                    type="text"
                                                                    value={val}
                                                                    placeholder={`Set ${col.label}...`}
                                                                    onChange={e => handleUpdateRecipientDynamicValue(r.id, col.key, e.target.value)}
                                                                    className={`w-full bg-slate-950/60 border rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-brand-cyan transition-all ${
                                                                        val.trim() !== ''
                                                                            ? 'border-brand-cyan/50 bg-brand-cyan/[0.04]'
                                                                            : 'border-white/10'
                                                                    } ${col.type === 'TIME' || col.type === 'NUMBER' ? 'font-mono' : ''}`}
                                                                />
                                                                {isUrl && (
                                                                    <a
                                                                        href={val}
                                                                        target="_blank"
                                                                        rel="noopener noreferrer"
                                                                        className="p-1 rounded bg-white/5 hover:bg-white/15 text-brand-cyan hover:text-white border border-white/10 shrink-0 transition-all"
                                                                        title="Open link in new tab"
                                                                    >
                                                                        <ExternalLink size={11} />
                                                                    </a>
                                                                )}
                                                                {val.trim() !== '' && i < filteredRecipients.length - 1 && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleQuickFillDown(i, col.key, val)}
                                                                        className="px-1.5 py-1 rounded bg-purple-500/15 hover:bg-purple-500/30 border border-purple-500/30 text-purple-300 text-[10px] font-bold shrink-0 transition-all cursor-pointer flex items-center gap-0.5"
                                                                        title="Auto-fill sequence down for all subsequent candidates"
                                                                    >
                                                                        <Zap size={10} />
                                                                        <span className="hidden xl:inline">Fill &darr;</span>
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </td>
                                                    );
                                                })}

                                                {/* Empty Cell for Add Column Header Alignment */}
                                                <td className="p-2 border-l border-white/5 text-center text-white/20">
                                                    •
                                                </td>

                                                <td className="p-3 max-w-xs truncate text-slate-300">
                                                    {effective?.subject || '(No subject)'}
                                                </td>

                                                <td className="p-3">
                                                    {effective?.attachments?.length > 0 ? (
                                                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1 w-max">
                                                            <FileCheck size={11} />
                                                            <span>{effective.attachments.length} {effective.attachments.length === 1 ? 'file' : 'files'}</span>
                                                        </span>
                                                    ) : (
                                                        <span className="text-white/30 text-[11px]">None</span>
                                                    )}
                                                </td>

                                                <td className="p-3 text-right">
                                                    <div className="flex items-center justify-end gap-1.5">
                                                        <button
                                                            type="button"
                                                            onClick={() => openIndividualComposeModal(r)}
                                                            className={`px-2.5 py-1 rounded-lg border text-xs font-bold transition-all flex items-center gap-1 cursor-pointer ${effective?.isCustomized
                                                                    ? 'bg-purple-500/20 border-purple-500/40 text-purple-300 hover:bg-purple-500/30'
                                                                    : 'bg-white/5 border-white/10 text-white/80 hover:text-white hover:bg-white/10'
                                                                }`}
                                                            title="Customize Subject, Body, and Attachments for this recipient"
                                                        >
                                                            <Edit3 size={12} className={effective?.isCustomized ? 'text-purple-300' : 'text-brand-cyan'} />
                                                            <span>{effective?.isCustomized ? 'Personalized' : 'Edit Email'}</span>
                                                        </button>

                                                        <button
                                                            type="button"
                                                            onClick={() => setPreviewModal({ isOpen: true, recipient: r, previewDevice: 'desktop', mode: 'visual' })}
                                                            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/60 hover:text-white cursor-pointer"
                                                            title="Preview rendered email for this recipient"
                                                        >
                                                            <Eye size={14} />
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </>
            )}

            {/* ══════════════════════════════════════════════════════
                MODAL 1: DYNAMIC SUBJECT, BODY & ATTACHMENT COMPOSER
            ══════════════════════════════════════════════════════ */}
            <AnimatePresence>
                {composeModal.isOpen && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-md">
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            className="glass-card bg-slate-900/95 border border-white/15 rounded-3xl max-w-6xl w-full h-[92vh] flex flex-col shadow-2xl overflow-hidden backdrop-blur-2xl"
                        >
                            {/* Hidden file input for composer attachments */}
                            <input
                                ref={composeAttachmentInputRef}
                                type="file"
                                multiple
                                onChange={handleComposerAttachmentUpload}
                                className="hidden"
                            />

                            {/* Modal Header */}
                            <div className="p-5 border-b border-white/10 flex items-center justify-between bg-slate-950/40">
                                <div>
                                    <div className="flex items-center gap-2">
                                        <Edit3 size={18} className="text-brand-cyan" />
                                        <h3 className="text-lg font-black text-white">{composeModal.title}</h3>
                                    </div>
                                    <p className="text-xs text-slate-400 mt-0.5">{composeModal.subtitle}</p>
                                </div>

                                <div className="flex items-center gap-2">
                                    {/* Candidate Navigation (if Individual mode) */}
                                    {composeModal.targetType === 'INDIVIDUAL' && recipients.length > 1 && (
                                        <div className="flex items-center gap-1 px-2.5 py-1 bg-white/5 rounded-xl border border-white/10 text-xs font-bold text-white/70">
                                            <button
                                                type="button"
                                                disabled={recipients.findIndex(r => r.id === composeModal.targetId) <= 0}
                                                onClick={() => navigateIndividualComposer(-1)}
                                                className="p-1 rounded hover:bg-white/10 text-white disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                                                title="Previous Candidate"
                                            >
                                                <ChevronLeft size={14} />
                                            </button>
                                            <span className="font-mono text-[11px] text-white px-1">
                                                {recipients.findIndex(r => r.id === composeModal.targetId) + 1} of {recipients.length}
                                            </span>
                                            <button
                                                type="button"
                                                disabled={recipients.findIndex(r => r.id === composeModal.targetId) >= recipients.length - 1}
                                                onClick={() => navigateIndividualComposer(1)}
                                                className="p-1 rounded hover:bg-white/10 text-white disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                                                title="Next Candidate"
                                            >
                                                <ChevronRight size={14} />
                                            </button>
                                        </div>
                                    )}

                                    {/* Desktop View Mode Toggle */}
                                    <div className="hidden sm:flex p-0.5 bg-white/5 rounded-xl border border-white/10 text-xs font-bold">
                                        <button
                                            type="button"
                                            onClick={() => setComposeModal(prev => ({ ...prev, viewMode: 'edit' }))}
                                            className={`px-3 py-1 rounded-lg ${composeModal.viewMode === 'edit' ? 'bg-white/20 text-white font-black' : 'text-white/50'}`}
                                        >
                                            Editor Only
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setComposeModal(prev => ({ ...prev, viewMode: 'split' }))}
                                            className={`px-3 py-1 rounded-lg ${composeModal.viewMode === 'split' ? 'bg-white/20 text-white font-black' : 'text-white/50'}`}
                                        >
                                            Split View
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setComposeModal(prev => ({ ...prev, viewMode: 'preview' }))}
                                            className={`px-3 py-1 rounded-lg ${composeModal.viewMode === 'preview' ? 'bg-white/20 text-white font-black' : 'text-white/50'}`}
                                        >
                                            Live Preview
                                        </button>
                                    </div>

                                    <button
                                        type="button"
                                        onClick={() => setComposeModal(prev => ({ ...prev, isOpen: false }))}
                                        className="p-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 hover:text-white cursor-pointer"
                                    >
                                        <X size={18} />
                                    </button>
                                </div>
                            </div>

                            {/* Modal Body: Editor + Live Preview */}
                            <div className="flex-1 overflow-hidden grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-white/10">

                                {/* Left: Form Editor */}
                                <div className={`overflow-y-auto p-6 space-y-5 ${composeModal.viewMode === 'preview' ? 'hidden' : composeModal.viewMode === 'edit' ? 'lg:col-span-12' : 'lg:col-span-7'
                                    }`}>
                                    {/* Email Header Branding & Community Name */}
                                    <div className="bg-slate-950/40 border border-white/10 rounded-2xl p-4 space-y-3">
                                        <div className="flex items-center justify-between">
                                            <span className="text-[10px] font-black uppercase tracking-wider text-brand-cyan flex items-center gap-1.5">
                                                <Sparkles size={12} className="text-brand-cyan" />
                                                <span>Header Branding & Community Title</span>
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => setComposeModal(prev => ({
                                                    ...prev,
                                                    headerTitle: 'AWS Cloud Community',
                                                    badgeText: 'AWS SBG DDU',
                                                    footerText: 'AWS Student Builder Group • Dharmsinh Desai University'
                                                }))}
                                                className="text-[10px] text-slate-400 hover:text-white transition-colors cursor-pointer flex items-center gap-1"
                                                title="Reset header title and badge to default AWS community"
                                            >
                                                <RotateCcw size={10} />
                                                <span>Reset Default</span>
                                            </button>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                            <div className="sm:col-span-2">
                                                <div className="flex items-center justify-between mb-1">
                                                    <label className="text-[10px] font-bold text-slate-300">
                                                        Header Title / Community Name (Editable)
                                                    </label>
                                                    <span className="text-[9px] text-brand-cyan/70">Updates live in preview</span>
                                                </div>
                                                <input
                                                    type="text"
                                                    value={composeModal.headerTitle}
                                                    onChange={e => setComposeModal(prev => ({ ...prev, headerTitle: e.target.value }))}
                                                    placeholder="AWS Cloud Community"
                                                    className="w-full bg-slate-900/90 border border-white/15 rounded-xl px-3.5 py-2.5 text-xs text-white font-bold outline-none focus:border-brand-cyan transition-all"
                                                />
                                            </div>
                                            <div>
                                                <label className="text-[10px] font-bold text-slate-300 block mb-1">
                                                    Header Badge / Pill
                                                </label>
                                                <input
                                                    type="text"
                                                    value={composeModal.badgeText}
                                                    onChange={e => setComposeModal(prev => ({ ...prev, badgeText: e.target.value }))}
                                                    placeholder="AWS SBG DDU"
                                                    className="w-full bg-slate-900/90 border border-white/15 rounded-xl px-3.5 py-2.5 text-xs text-brand-cyan font-mono font-bold outline-none focus:border-brand-cyan transition-all"
                                                />
                                            </div>
                                        </div>
                                    </div>

                                    {/* Subject Line Input */}
                                    <div>
                                        <div className="flex items-center justify-between mb-1">
                                            <label className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                                                Subject Line (Supports dynamic tags)
                                            </label>
                                            <span className="text-[10px] text-brand-cyan/80">Click a tag below to insert</span>
                                        </div>
                                        <input
                                            ref={composeSubjectInputRef}
                                            type="text"
                                            value={composeModal.subject}
                                            onChange={e => setComposeModal(prev => ({ ...prev, subject: e.target.value }))}
                                            placeholder="e.g. Schedule Update for {{name}}"
                                            className="w-full bg-slate-950/60 border border-white/15 rounded-xl px-4 py-3 text-sm text-white font-bold outline-none focus:border-brand-cyan"
                                        />
                                    </div>

                                    {/* Clickable Variable Tags Bar */}
                                    <div>
                                        <div className="flex items-center justify-between mb-1.5">
                                            <label className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                                                Insert Dynamic Tag:
                                            </label>
                                            <button
                                                type="button"
                                                onClick={() => setCreateTagModalOpen(true)}
                                                className="text-[10px] text-brand-cyan font-bold hover:underline flex items-center gap-1 cursor-pointer"
                                            >
                                                <Plus size={11} />
                                                <span>New Tag</span>
                                            </button>
                                        </div>
                                        <div className="flex flex-wrap gap-1.5 p-2 bg-slate-950/40 border border-white/10 rounded-xl max-h-24 overflow-y-auto">
                                            {availableTags.map(item => (
                                                <button
                                                    key={item.tag}
                                                    type="button"
                                                    onClick={() => insertTagIntoComposer(item.tag, 'body')}
                                                    className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-brand-cyan/20 border border-white/10 hover:border-brand-cyan/40 text-[11px] font-mono font-bold text-white/80 hover:text-brand-cyan transition-all cursor-pointer"
                                                    title={`Insert ${item.tag} into email body`}
                                                >
                                                    {item.tag}
                                                </button>
                                            ))}
                                        </div>
                                    </div>

                                    {/* Message Body Textarea */}
                                    <div>
                                        <label className="text-[10px] font-black uppercase tracking-wider text-slate-400 block mb-1">
                                            Email Message Body
                                        </label>
                                        <textarea
                                            ref={composeTextareaRef}
                                            rows={9}
                                            value={composeModal.messageBody}
                                            onChange={e => setComposeModal(prev => ({ ...prev, messageBody: e.target.value }))}
                                            placeholder="Write your email message here..."
                                            className="w-full bg-slate-950/60 border border-white/15 rounded-xl p-4 text-sm text-white font-sans leading-relaxed outline-none focus:border-brand-cyan resize-y"
                                        />
                                    </div>

                                    {/* Attachments Section */}
                                    <div className="space-y-3 pt-2 border-t border-white/5">
                                        <div className="flex items-center justify-between">
                                            <label className="text-xs font-bold text-white/80 flex items-center gap-2">
                                                <Paperclip size={14} className="text-brand-cyan" />
                                                <span>File Attachments ({composeModal.attachments.length})</span>
                                            </label>
                                            <button
                                                type="button"
                                                onClick={() => composeAttachmentInputRef.current?.click()}
                                                className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-bold text-white transition-all flex items-center gap-1.5 cursor-pointer"
                                            >
                                                <Plus size={13} className="text-brand-cyan" />
                                                <span>Attach Files</span>
                                            </button>
                                        </div>

                                        {composeModal.attachments.length > 0 ? (
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                                {composeModal.attachments.map(att => (
                                                    <div key={att.filename} className="flex items-center justify-between p-2.5 bg-slate-950/40 border border-white/10 rounded-xl text-xs">
                                                        <div className="flex items-center gap-2 truncate">
                                                            {getFileIcon(att.contentType, att.filename)}
                                                            <span className="text-white font-bold truncate max-w-[150px]">{att.filename}</span>
                                                            <span className="text-slate-400 text-[10px] font-mono">({att.formattedSize})</span>
                                                        </div>
                                                        <button
                                                            type="button"
                                                            onClick={() => setComposeModal(prev => ({
                                                                ...prev,
                                                                attachments: prev.attachments.filter(a => a.filename !== att.filename)
                                                            }))}
                                                            className="p-1 text-white/40 hover:text-rose-400 cursor-pointer"
                                                        >
                                                            <X size={13} />
                                                        </button>
                                                    </div>
                                                ))}
                                            </div>
                                        ) : (
                                            <div
                                                onClick={() => composeAttachmentInputRef.current?.click()}
                                                className="p-3 border border-dashed border-white/10 rounded-xl text-center text-xs text-slate-400 cursor-pointer hover:border-white/20 transition-all"
                                            >
                                                No files attached. Click to add PDF passes, schedules, or documents.
                                            </div>
                                        )}
                                    </div>

                                    {/* Footer Signature & Theme Preset */}
                                    <div className="bg-slate-950/40 border border-white/10 rounded-2xl p-4 space-y-3">
                                        <div className="flex items-center justify-between">
                                            <span className="text-[10px] font-black uppercase tracking-wider text-slate-300">
                                                Footer Signature & Theme Preset
                                            </span>
                                        </div>
                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                                            <div className="sm:col-span-2">
                                                <label className="text-[10px] font-bold text-slate-400 block mb-1">
                                                    Footer Organization / Sign-off
                                                </label>
                                                <input
                                                    type="text"
                                                    value={composeModal.footerText}
                                                    onChange={e => setComposeModal(prev => ({ ...prev, footerText: e.target.value }))}
                                                    placeholder="AWS Student Builder Group • Dharmsinh Desai University"
                                                    className="w-full bg-slate-900/90 border border-white/15 rounded-xl px-3.5 py-2 text-xs text-white outline-none focus:border-brand-cyan transition-all"
                                                />
                                            </div>
                                            <div>
                                                <label className="text-[10px] font-bold text-slate-400 block mb-1">
                                                    Theme Style
                                                </label>
                                                <select
                                                    value={composeModal.themeKey}
                                                    onChange={e => setComposeModal(prev => ({ ...prev, themeKey: e.target.value }))}
                                                    className="w-full bg-slate-900/90 border border-white/15 rounded-xl px-3 py-2 text-xs text-white font-bold outline-none focus:border-brand-cyan cursor-pointer transition-all"
                                                >
                                                    {Object.values(THEME_PRESETS).map(th => (
                                                        <option key={th.id} value={th.id}>{th.name}</option>
                                                    ))}
                                                </select>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                {/* Right: Live Interactive Sandbox Preview */}
                                <div className={`overflow-y-auto p-6 bg-slate-950/20 flex flex-col space-y-4 ${composeModal.viewMode === 'edit' ? 'hidden' : composeModal.viewMode === 'preview' ? 'lg:col-span-12' : 'lg:col-span-5'
                                    }`}>
                                    <div className="flex items-center justify-between">
                                        <div className="flex items-center gap-2">
                                            <Eye size={15} className="text-brand-cyan" />
                                            <span className="text-xs font-black uppercase tracking-wider text-white">Live Render Preview</span>
                                        </div>
                                        <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                                            Dynamic Tag Sync Active
                                        </span>
                                    </div>

                                    {/* Preview Simulation Header */}
                                    {modalLivePreview && (
                                        <div className="bg-slate-950/40 p-3 rounded-xl border border-white/10 text-xs space-y-1">
                                            <div className="flex justify-between text-slate-400 text-[11px]">
                                                <span>Simulated Candidate:</span>
                                                <strong className="text-white font-bold">{modalLivePreview.sample?.name} ({modalLivePreview.sample?.email})</strong>
                                            </div>
                                            <div className="text-[11px] text-slate-400 truncate">
                                                <span>Subject: </span>
                                                <span className="text-brand-cyan font-bold">{modalLivePreview.interpolatedSubject}</span>
                                            </div>
                                        </div>
                                    )}

                                    {/* Live Email Iframe */}
                                    <div className="flex-1 rounded-xl overflow-hidden border border-white/10 shadow-2xl bg-slate-950/80 min-h-[420px]">
                                        <iframe
                                            title="Live Email Preview"
                                            srcDoc={modalLivePreview?.html || ''}
                                            className="w-full h-full min-h-[420px] bg-transparent border-0"
                                            sandbox="allow-same-origin"
                                        />
                                    </div>
                                </div>
                            </div>

                            {/* Modal Footer */}
                            <div className="p-4 border-t border-white/10 flex items-center justify-between bg-slate-950/40">
                                <button
                                    type="button"
                                    onClick={() => setComposeModal(prev => ({ ...prev, isOpen: false }))}
                                    className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold transition-all cursor-pointer"
                                >
                                    Cancel
                                </button>

                                <div className="flex items-center gap-2">
                                    {composeModal.targetType === 'INDIVIDUAL' && recipients.findIndex(r => r.id === composeModal.targetId) < recipients.length - 1 && (
                                        <button
                                            type="button"
                                            onClick={() => saveComposeModal(true)}
                                            className="px-4 py-2.5 rounded-xl bg-purple-500/20 hover:bg-purple-500/30 text-purple-300 border border-purple-500/40 text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5"
                                            title="Save changes and immediately edit next candidate"
                                        >
                                            <span>Save & Next Candidate</span>
                                            <ArrowRight size={13} />
                                        </button>
                                    )}

                                    <button
                                        type="button"
                                        onClick={() => saveComposeModal(false)}
                                        className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-brand-cyan to-blue-500 text-brand-dark font-black text-xs tracking-wide shadow-lg shadow-brand-cyan/20 transition-all cursor-pointer hover:opacity-95"
                                    >
                                        Save & Apply &rarr;
                                    </button>
                                </div>
                            </div>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>

            {/* ══════════════════════════════════════════════════════
                MODAL 2: SINGLE RECIPIENT PREVIEW MODAL
            ══════════════════════════════════════════════════════ */}
            <AnimatePresence>
                {previewModal.isOpen && previewModal.recipient && (() => {
                    const effective = getEffectiveRecipientEmail(previewModal.recipient);
                    return (
                        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
                            <motion.div
                                initial={{ opacity: 0, scale: 0.95 }}
                                animate={{ opacity: 1, scale: 1 }}
                                exit={{ opacity: 0, scale: 0.95 }}
                                className="glass-card bg-slate-900/95 border border-white/15 rounded-3xl max-w-4xl w-full h-[88vh] flex flex-col shadow-2xl overflow-hidden backdrop-blur-2xl"
                            >
                                <div className="p-5 border-b border-white/10 flex items-center justify-between bg-slate-950/40">
                                    <div>
                                        <div className="flex items-center gap-2">
                                            <Eye size={18} className="text-brand-cyan" />
                                            <h3 className="text-lg font-black text-white">Final Email Preview</h3>
                                        </div>
                                        <p className="text-xs text-slate-400 font-mono mt-0.5">
                                            To: {previewModal.recipient.name} ({previewModal.recipient.email})
                                        </p>
                                    </div>

                                    <div className="flex items-center gap-2">
                                        <div className="flex p-0.5 bg-white/5 rounded-xl border border-white/10">
                                            <button
                                                type="button"
                                                onClick={() => setPreviewModal(prev => ({ ...prev, previewDevice: 'desktop' }))}
                                                className={`p-1.5 rounded-lg ${previewModal.previewDevice === 'desktop' ? 'bg-white/20 text-white' : 'text-white/40'}`}
                                            >
                                                <Monitor size={14} />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setPreviewModal(prev => ({ ...prev, previewDevice: 'mobile' }))}
                                                className={`p-1.5 rounded-lg ${previewModal.previewDevice === 'mobile' ? 'bg-white/20 text-white' : 'text-white/40'}`}
                                            >
                                                <Smartphone size={14} />
                                            </button>
                                        </div>

                                        <button
                                            type="button"
                                            onClick={() => setPreviewModal({ isOpen: false, recipient: null, previewDevice: 'desktop', mode: 'visual' })}
                                            className="p-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 hover:text-white"
                                        >
                                            <X size={18} />
                                        </button>
                                    </div>
                                </div>

                                <div className="p-4 bg-slate-950/20 border-b border-white/5 text-xs flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                        <span className="text-slate-400">Subject: </span>
                                        <strong className="text-white">{effective.subject}</strong>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <span className="text-slate-400">Files: </span>
                                        <span className="text-emerald-400 font-bold">{effective.attachments.length} attached</span>
                                    </div>
                                </div>

                                <div className="flex-1 overflow-y-auto p-4 flex justify-center bg-black/40">
                                    <div className={`w-full transition-all ${previewModal.previewDevice === 'mobile' ? 'max-w-[360px]' : 'max-w-2xl'}`}>
                                        <div className="rounded-xl overflow-hidden border border-white/10 shadow-2xl bg-slate-950/80 h-[580px]">
                                            <iframe
                                                title="Recipient Email Preview"
                                                srcDoc={effective.html}
                                                className="w-full h-full bg-transparent border-0"
                                                sandbox="allow-same-origin"
                                            />
                                        </div>
                                    </div>
                                </div>

                                <div className="p-4 border-t border-white/10 flex justify-end bg-slate-950/40">
                                    <button
                                        type="button"
                                        onClick={() => setPreviewModal({ isOpen: false, recipient: null, previewDevice: 'desktop', mode: 'visual' })}
                                        className="px-5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs cursor-pointer"
                                    >
                                        Close Preview
                                    </button>
                                </div>
                            </motion.div>
                        </div>
                    );
                })()}
            </AnimatePresence>

            {/* ══════════════════════════════════════════════════════
                MODAL 3: IMPORT / ADD RECIPIENTS MODAL
            ══════════════════════════════════════════════════════ */}
            <AnimatePresence>
                {importModalOpen && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            className="glass-card bg-slate-900/95 border border-white/15 rounded-3xl max-w-xl w-full p-6 sm:p-8 shadow-2xl space-y-5 backdrop-blur-2xl"
                        >
                            <div className="flex items-center justify-between pb-3 border-b border-white/10">
                                <div className="flex items-center gap-2">
                                    <Upload size={18} className="text-brand-cyan" />
                                    <h3 className="text-lg font-black text-white">Import Recipients</h3>
                                </div>
                                <button
                                    onClick={() => setImportModalOpen(false)}
                                    className="p-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 hover:text-white cursor-pointer"
                                >
                                    <X size={18} />
                                </button>
                            </div>

                            {/* Source Tabs */}
                            <div className="flex p-1 bg-white/5 rounded-xl border border-white/10 text-xs font-bold">
                                {[
                                    { id: 'UPLOAD', label: 'CSV / Excel' },
                                    { id: 'MEMBERS', label: 'Club Members' },
                                    { id: 'EVENTS', label: 'Event Attendees' },
                                    { id: 'MANUAL', label: 'Paste Text' },
                                ].map(tab => (
                                    <button
                                        key={tab.id}
                                        type="button"
                                        onClick={() => setImportTab(tab.id)}
                                        className={`flex-1 py-1.5 rounded-lg text-center cursor-pointer transition-all ${importTab === tab.id ? 'bg-brand-cyan text-brand-dark font-black shadow-xs' : 'text-white/60 hover:text-white'}`}
                                    >
                                        {tab.label}
                                    </button>
                                ))}
                            </div>

                            {/* TAB 1: CSV / EXCEL */}
                            {importTab === 'UPLOAD' && (
                                <div className="space-y-4">
                                    <input
                                        ref={fileInputRef}
                                        type="file"
                                        accept=".csv, .xlsx, .xls"
                                        className="hidden"
                                        onChange={handleFileUpload}
                                    />
                                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                                        <span>Spreadsheet columns automatically become dynamic tags.</span>
                                        <button
                                            type="button"
                                            onClick={handleDownloadCsvTemplate}
                                            className="text-brand-cyan hover:underline flex items-center gap-1 font-bold cursor-pointer"
                                            title="Download preformatted CSV"
                                        >
                                            <Download size={12} />
                                            <span>Template CSV</span>
                                        </button>
                                    </div>

                                    <div
                                        onClick={() => fileInputRef.current?.click()}
                                        className="border-2 border-dashed border-white/15 hover:border-brand-cyan/50 rounded-2xl p-6 text-center cursor-pointer transition-all bg-white/[0.02]"
                                    >
                                        <FileSpreadsheet size={28} className="text-brand-cyan mx-auto mb-2" />
                                        <p className="text-sm font-bold text-white">
                                            {uploadedFileName || 'Choose CSV or Excel Spreadsheet'}
                                        </p>
                                        <p className="text-xs text-slate-400 mt-1">Click to browse your device.</p>
                                    </div>

                                    {uploadedRawData.length > 0 && (
                                        <div className="p-3 bg-slate-950/40 rounded-xl border border-white/10 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                                            <div>
                                                <label className="text-[10px] text-slate-400 block mb-1">Email Column</label>
                                                <select
                                                    value={emailCol}
                                                    onChange={e => setEmailCol(e.target.value)}
                                                    className="w-full bg-slate-950/60 border border-white/15 rounded-lg px-2 py-1 text-white text-xs outline-none focus:border-brand-cyan"
                                                >
                                                    {uploadedColumns.map(c => <option key={c} value={c}>{c}</option>)}
                                                </select>
                                            </div>
                                            <div>
                                                <label className="text-[10px] text-slate-400 block mb-1">Name Column</label>
                                                <select
                                                    value={nameCol}
                                                    onChange={e => setNameCol(e.target.value)}
                                                    className="w-full bg-slate-950/60 border border-white/15 rounded-lg px-2 py-1 text-white text-xs outline-none focus:border-brand-cyan"
                                                >
                                                    <option value="">Auto-Detect</option>
                                                    {uploadedColumns.map(c => <option key={c} value={c}>{c}</option>)}
                                                </select>
                                            </div>
                                            <div>
                                                <label className="text-[10px] text-slate-400 block mb-1">Subject Column (Optional)</label>
                                                <select
                                                    value={subjectCol}
                                                    onChange={e => setSubjectCol(e.target.value)}
                                                    className="w-full bg-slate-950/60 border border-white/15 rounded-lg px-2 py-1 text-white text-xs outline-none focus:border-brand-cyan"
                                                >
                                                    <option value="">-- Use Default / Group Subject --</option>
                                                    {uploadedColumns.map(c => <option key={c} value={c}>{c}</option>)}
                                                </select>
                                            </div>
                                            <div>
                                                <label className="text-[10px] text-slate-400 block mb-1">Body Column (Optional)</label>
                                                <select
                                                    value={bodyCol}
                                                    onChange={e => setBodyCol(e.target.value)}
                                                    className="w-full bg-slate-950/60 border border-white/15 rounded-lg px-2 py-1 text-white text-xs outline-none focus:border-brand-cyan"
                                                >
                                                    <option value="">-- Use Default / Group Body --</option>
                                                    {uploadedColumns.map(c => <option key={c} value={c}>{c}</option>)}
                                                </select>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* TAB 2: CLUB MEMBERS */}
                            {importTab === 'MEMBERS' && (
                                <div className="p-4 bg-slate-950/40 rounded-2xl border border-white/10 text-xs space-y-2">
                                    <div className="flex justify-between items-center">
                                        <span className="font-bold text-white">Verified Club Members</span>
                                        <span className="px-2 py-0.5 rounded bg-brand-cyan/10 text-brand-cyan font-bold font-mono">
                                            {dbMembers.length} in Database
                                        </span>
                                    </div>
                                    <p className="text-slate-400 text-[11px]">Loads all verified club leaders, faculty, and student delegates from Supabase.</p>
                                </div>
                            )}

                            {/* TAB 3: EVENT ATTENDEES */}
                            {importTab === 'EVENTS' && (
                                <div className="space-y-3 text-xs">
                                    <label className="text-[10px] uppercase text-slate-400 block">Select Event</label>
                                    <select
                                        value={selectedEventId}
                                        onChange={e => setSelectedEventId(e.target.value)}
                                        className="w-full bg-slate-950/60 border border-white/15 rounded-xl px-3 py-2 text-white text-xs outline-none"
                                    >
                                        <option value="">-- Choose an Event --</option>
                                        {dbEvents.map(e => <option key={e.id} value={e.id}>{e.title}</option>)}
                                    </select>
                                    {selectedEventId && (
                                        <p className="text-brand-cyan font-bold font-mono">{eventAttendees.length} Registered Attendees Found</p>
                                    )}
                                </div>
                            )}

                            {/* TAB 4: MANUAL */}
                            {importTab === 'MANUAL' && (
                                <div className="space-y-2">
                                    <label className="text-[10px] uppercase text-slate-400 block">Paste Emails (Comma or Newline)</label>
                                    <textarea
                                        rows={4}
                                        value={manualEmailsText}
                                        onChange={e => setManualEmailsText(e.target.value)}
                                        placeholder="alex@domain.com, rahul@college.edu&#10;sarah@test.org"
                                        className="w-full bg-slate-950/60 border border-white/15 rounded-xl p-3 text-xs text-white font-mono outline-none"
                                    />
                                </div>
                            )}

                            <div className="flex gap-3 pt-2">
                                <button
                                    type="button"
                                    onClick={() => setImportModalOpen(false)}
                                    className="flex-1 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold cursor-pointer"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    onClick={confirmImport}
                                    className="flex-1 py-2.5 rounded-xl bg-brand-cyan text-brand-dark font-black text-xs hover:opacity-95 cursor-pointer shadow-md shadow-brand-cyan/20"
                                >
                                    Confirm Import
                                </button>
                            </div>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>

            {/* ══════════════════════════════════════════════════════
                MODAL 4: GROUP SPLITTER MODAL (e.g. 50 into 5 groups of 10)
            ══════════════════════════════════════════════════════ */}
            <AnimatePresence>
                {splitModalOpen && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            className="glass-card bg-slate-900/95 border border-white/15 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 backdrop-blur-2xl"
                        >
                            <div className="flex items-center justify-between pb-3 border-b border-white/10">
                                <div className="flex items-center gap-2">
                                    <Split size={18} className="text-purple-400" />
                                    <h3 className="text-lg font-black text-white">Divide Audience into Groups</h3>
                                </div>
                                <button onClick={() => setSplitModalOpen(false)} className="p-1 text-white/50 hover:text-white cursor-pointer">
                                    <X size={18} />
                                </button>
                            </div>

                            <p className="text-xs text-slate-400">
                                Automatically divide your {recipients.length} candidates into multiple custom groups.
                            </p>

                            <div className="space-y-3 text-xs">
                                <div className="flex p-1 bg-white/5 rounded-xl border border-white/10 font-bold">
                                    <button
                                        type="button"
                                        onClick={() => setSplitStrategy('EQUAL')}
                                        className={`flex-1 py-1.5 rounded-lg cursor-pointer ${splitStrategy === 'EQUAL' ? 'bg-purple-500 text-white font-black' : 'text-white/60'}`}
                                    >
                                        Equal Slices
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setSplitStrategy('CUSTOM')}
                                        className={`flex-1 py-1.5 rounded-lg cursor-pointer ${splitStrategy === 'CUSTOM' ? 'bg-purple-500 text-white font-black' : 'text-white/60'}`}
                                    >
                                        Custom Numbers (e.g. 10, 40)
                                    </button>
                                </div>

                                {splitStrategy === 'EQUAL' ? (
                                    <div>
                                        <label className="text-[10px] text-slate-400 block mb-1">Number of Groups to Create</label>
                                        <input
                                            type="number"
                                            min="2"
                                            max="20"
                                            value={splitNumGroups}
                                            onChange={e => setSplitNumGroups(e.target.value)}
                                            className="w-full bg-slate-950/60 border border-white/15 rounded-xl px-3 py-2 text-white font-bold text-xs"
                                        />
                                        <p className="text-[11px] text-slate-400 mt-1">
                                            {recipients.length} candidates will be divided into {splitNumGroups} groups of ~{Math.ceil(recipients.length / (parseInt(splitNumGroups) || 1))} each.
                                        </p>
                                    </div>
                                ) : (
                                    <div>
                                        <label className="text-[10px] text-slate-400 block mb-1">Group Sizes (Comma-separated)</label>
                                        <input
                                            type="text"
                                            value={splitCustomCounts}
                                            onChange={e => setSplitCustomCounts(e.target.value)}
                                            placeholder="10, 40"
                                            className="w-full bg-slate-950/60 border border-white/15 rounded-xl px-3 py-2 text-white font-bold text-xs"
                                        />
                                    </div>
                                )}
                            </div>

                            <div className="flex gap-3 pt-2">
                                <button
                                    type="button"
                                    onClick={() => setSplitModalOpen(false)}
                                    className="flex-1 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold cursor-pointer"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    onClick={handleSplitRecipients}
                                    className="flex-1 py-2.5 rounded-xl bg-purple-500 hover:bg-purple-600 text-white text-xs font-black cursor-pointer shadow-md shadow-purple-500/20"
                                >
                                    Apply & Divide
                                </button>
                            </div>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>

            {/* ══════════════════════════════════════════════════════
                MODAL 5: BULK AUTO-MATCH PERSONALIZED PDFS
            ══════════════════════════════════════════════════════ */}
            <AnimatePresence>
                {bulkMatchModalOpen && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            className="glass-card bg-slate-900/95 border border-white/15 rounded-3xl max-w-3xl w-full p-6 shadow-2xl flex flex-col max-h-[85vh] space-y-4 backdrop-blur-2xl"
                        >
                            <div className="flex items-center justify-between pb-3 border-b border-white/10">
                                <div className="flex items-center gap-2">
                                    <FileCheck size={18} className="text-emerald-400" />
                                    <h3 className="text-lg font-black text-white">Bulk Personalized Files Matcher</h3>
                                </div>
                                <button onClick={() => setBulkMatchModalOpen(false)} className="p-1 text-white/50 hover:text-white cursor-pointer">
                                    <X size={18} />
                                </button>
                            </div>

                            <p className="text-xs text-slate-400">
                                Review matched PDF attachments. Filenames matching candidate names or emails are automatically paired.
                            </p>

                            <div className="flex-1 overflow-y-auto border border-white/10 rounded-xl bg-slate-950/40">
                                <table className="w-full text-left text-xs">
                                    <thead className="bg-slate-950/80 text-slate-400 font-mono text-[10px] uppercase sticky top-0">
                                        <tr>
                                            <th className="p-3">File</th>
                                            <th className="p-3">Size</th>
                                            <th className="p-3">Matched Candidate</th>
                                            <th className="p-3 text-right">Remove</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-white/5">
                                        {bulkFiles.map((file, idx) => (
                                            <tr key={idx} className="hover:bg-white/[0.03]">
                                                <td className="p-3 font-bold text-white flex items-center gap-1.5 truncate max-w-xs">
                                                    {getFileIcon(file.contentType, file.filename)}
                                                    <span className="truncate">{file.filename}</span>
                                                </td>
                                                <td className="p-3 font-mono text-slate-400">{file.formattedSize}</td>
                                                <td className="p-3">
                                                    <select
                                                        value={file.matchedRecipientId}
                                                        onChange={e => {
                                                            const newId = e.target.value;
                                                            setBulkFiles(prev => prev.map((item, i) => i === idx ? { ...item, matchedRecipientId: newId } : item));
                                                        }}
                                                        className={`w-full bg-slate-950/60 border rounded-lg px-2 py-1 text-xs font-bold outline-none cursor-pointer ${file.matchedRecipientId ? 'border-emerald-500/40 text-emerald-300' : 'border-amber-500/40 text-amber-300'}`}
                                                    >
                                                        <option value="">-- No Match (Select Manually) --</option>
                                                        {recipients.map(r => (
                                                            <option key={r.id} value={r.id}>{r.name} ({r.email})</option>
                                                        ))}
                                                    </select>
                                                </td>
                                                <td className="p-3 text-right">
                                                    <button
                                                        type="button"
                                                        onClick={() => setBulkFiles(prev => prev.filter((_, i) => i !== idx))}
                                                        className="text-white/40 hover:text-rose-400 cursor-pointer"
                                                    >
                                                        <X size={14} />
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            <div className="flex gap-3 pt-2">
                                <button
                                    type="button"
                                    onClick={() => setBulkMatchModalOpen(false)}
                                    className="flex-1 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold cursor-pointer"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    onClick={confirmBulkFileMatches}
                                    className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-black cursor-pointer shadow-md shadow-emerald-500/20"
                                >
                                    Confirm & Attach Files
                                </button>
                            </div>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>

            {/* ══════════════════════════════════════════════════════
                MODAL 6: BROADCAST / DISPATCH CONFIRMATION
            ══════════════════════════════════════════════════════ */}
            <AnimatePresence>
                {broadcastModalOpen && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            className="glass-card bg-slate-900/95 border border-white/15 rounded-3xl max-w-lg w-full p-6 sm:p-8 shadow-2xl space-y-6 backdrop-blur-2xl"
                        >
                            {!broadcastResult ? (
                                <>
                                    <div className="flex items-center gap-3">
                                        <div className="w-12 h-12 rounded-2xl bg-brand-aws/10 text-brand-aws border border-brand-aws/20 flex items-center justify-center shrink-0">
                                            <Send size={24} />
                                        </div>
                                        <div>
                                            <h3 className="text-xl font-black text-white">Confirm Campaign Dispatch</h3>
                                            <p className="text-xs text-slate-400">
                                                {campaignMode === 'GROUPS' ? `${groups.length} Customized Groups` : 'Individual Personalized Campaign'}
                                            </p>
                                        </div>
                                    </div>

                                    {/* Manifest Summary */}
                                    <div className="bg-slate-950/40 rounded-2xl p-4 border border-white/10 space-y-2 text-xs">
                                        <div className="flex justify-between py-1 border-b border-white/5">
                                            <span className="text-slate-400">Total Target Audience:</span>
                                            <strong className="text-white font-mono">{recipients.length} Candidates</strong>
                                        </div>

                                        {campaignMode === 'GROUPS' ? (
                                            groups.map(g => {
                                                const count = recipients.filter(r => r.groupId === g.id).length;
                                                return (
                                                    <div key={g.id} className="flex justify-between py-1 border-b border-white/5 text-white/70">
                                                        <span>{g.name}:</span>
                                                        <span className="font-mono">{count} recipients • {g.attachments?.length || 0} files</span>
                                                    </div>
                                                );
                                            })
                                        ) : (
                                            <div className="flex justify-between py-1 border-b border-white/5 text-white/70">
                                                <span>Base Subject:</span>
                                                <span className="truncate max-w-[200px]">{baseTemplate.subject}</span>
                                            </div>
                                        )}
                                    </div>

                                    {/* Test Email Box */}
                                    <div className="p-3 bg-white/5 rounded-xl border border-white/10 space-y-2 text-xs">
                                        <span className="text-[10px] font-black uppercase text-slate-400 block">Send Test Preview to Inbox</span>
                                        <div className="flex gap-2">
                                            <input
                                                type="email"
                                                value={testEmail}
                                                onChange={e => setTestEmail(e.target.value)}
                                                placeholder="test@domain.com"
                                                className="flex-1 bg-slate-950/60 border border-white/15 rounded-xl px-3 py-1.5 text-xs text-white font-mono outline-none"
                                            />
                                            <button
                                                type="button"
                                                onClick={handleSendTest}
                                                disabled={isSendingTest || !testEmail}
                                                className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs cursor-pointer"
                                            >
                                                {isSendingTest ? 'Sending...' : 'Send Test'}
                                            </button>
                                        </div>
                                        {testResult && (
                                            <p className={`text-[11px] font-bold ${testResult.success ? 'text-emerald-400' : 'text-rose-400'}`}>
                                                {testResult.message || testResult.error}
                                            </p>
                                        )}
                                    </div>

                                    {/* Live Progress Bar when Broadcasting */}
                                    {isBroadcasting && (
                                        <div className="p-3.5 bg-brand-aws/10 rounded-2xl border border-brand-aws/20 space-y-2">
                                            <div className="flex justify-between items-center text-xs">
                                                <span className="text-white font-bold flex items-center gap-2">
                                                    <RefreshCw size={12} className="animate-spin text-brand-aws" />
                                                    {broadcastProgress.statusText || 'Broadcasting campaign...'}
                                                </span>
                                                <span className="text-brand-aws font-mono font-bold">
                                                    {Math.round(((broadcastProgress.sent + broadcastProgress.failed) / Math.max(1, broadcastProgress.total)) * 100)}%
                                                </span>
                                            </div>
                                            <div className="w-full bg-slate-900 rounded-full h-2 overflow-hidden border border-white/10">
                                                <div
                                                    className="bg-gradient-to-r from-brand-aws to-brand-blue h-full transition-all duration-300 rounded-full"
                                                    style={{
                                                        width: `${Math.min(100, Math.round(((broadcastProgress.sent + broadcastProgress.failed) / Math.max(1, broadcastProgress.total)) * 100))}%`
                                                    }}
                                                />
                                            </div>
                                            <div className="flex justify-between text-[10px] text-slate-400 font-mono">
                                                <span>Delivered: <strong className="text-emerald-400">{broadcastProgress.sent}</strong></span>
                                                {broadcastProgress.failed > 0 && <span>Failed: <strong className="text-rose-400">{broadcastProgress.failed}</strong></span>}
                                                <span>Total: {broadcastProgress.total}</span>
                                            </div>
                                        </div>
                                    )}

                                    <div className="flex gap-3 pt-2">
                                        <button
                                            type="button"
                                            disabled={isBroadcasting}
                                            onClick={() => setBroadcastModalOpen(false)}
                                            className="flex-1 py-3 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold cursor-pointer"
                                        >
                                            Cancel
                                        </button>
                                        <button
                                            type="button"
                                            disabled={isBroadcasting}
                                            onClick={handleBroadcast}
                                            className="flex-1 py-3 rounded-xl bg-gradient-to-r from-brand-aws to-brand-blue hover:opacity-95 text-white text-xs font-black tracking-wide shadow-lg shadow-brand-aws/20 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                                        >
                                            {isBroadcasting ? (
                                                <>
                                                    <RefreshCw size={14} className="animate-spin" />
                                                    <span className="truncate max-w-[200px]">{broadcastProgress.statusText || 'Broadcasting...'}</span>
                                                </>
                                            ) : (
                                                <>
                                                    <Send size={14} />
                                                    <span>Launch Broadcast</span>
                                                </>
                                            )}
                                        </button>
                                    </div>
                                </>
                            ) : (
                                /* Broadcast Results */
                                <div className="text-center space-y-4">
                                    <div className={`w-16 h-16 rounded-3xl mx-auto flex items-center justify-center ${broadcastResult.success && broadcastResult.failed === 0 ? 'bg-emerald-500/20 text-emerald-400' : 'bg-amber-500/20 text-amber-400'}`}>
                                        {broadcastResult.success && broadcastResult.failed === 0 ? <CheckCircle2 size={32} /> : <AlertCircle size={32} />}
                                    </div>

                                    <h3 className="text-2xl font-black text-white">Campaign Completed!</h3>
                                    <p className="text-xs text-slate-400">All emails have been processed by the dispatch pipeline.</p>

                                    <div className="grid grid-cols-3 gap-2 text-center text-xs">
                                        <div className="p-3 rounded-xl bg-white/5">
                                            <span className="text-slate-400 block text-[10px]">Targeted</span>
                                            <strong className="text-white text-lg">{broadcastResult.total}</strong>
                                        </div>
                                        <div className="p-3 rounded-xl bg-emerald-500/10 text-emerald-400">
                                            <span className="block text-[10px]">Sent</span>
                                            <strong className="text-lg">{broadcastResult.sent}</strong>
                                        </div>
                                        <div className="p-3 rounded-xl bg-rose-500/10 text-rose-400">
                                            <span className="block text-[10px]">Failed</span>
                                            <strong className="text-lg">{broadcastResult.failed}</strong>
                                        </div>
                                    </div>

                                    <button
                                        type="button"
                                        onClick={() => {
                                            setBroadcastModalOpen(false);
                                            setBroadcastResult(null);
                                        }}
                                        className="w-full py-3 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs cursor-pointer"
                                    >
                                        Done & Close
                                    </button>
                                </div>
                            )}
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>

            {/* ══════════════════════════════════════════════════════
                MODAL 7: BULK ASSIGNMENT ACTION MODAL (Fixed Value)
            ══════════════════════════════════════════════════════ */}
            <AnimatePresence>
                {bulkActionModal.isOpen && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            className="glass-card bg-slate-900/95 border border-white/15 rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4 backdrop-blur-2xl"
                        >
                            <div className="flex items-center justify-between pb-3 border-b border-white/10">
                                <div className="flex items-center gap-2">
                                    {bulkActionModal.actionType === 'TAG' && <Tag size={18} className="text-brand-cyan" />}
                                    {bulkActionModal.actionType === 'SUBJECT' && <Edit3 size={18} className="text-brand-cyan" />}
                                    {bulkActionModal.actionType === 'BODY' && <FileText size={18} className="text-brand-cyan" />}
                                    {bulkActionModal.actionType === 'ATTACHMENT' && <Paperclip size={18} className="text-emerald-400" />}
                                    <h3 className="text-lg font-black text-white">
                                        {bulkActionModal.actionType === 'TAG' && `Set Fixed {{${bulkActionModal.tagKey}}} for ${selectedRecipientIds.size} Candidates`}
                                        {bulkActionModal.actionType === 'SUBJECT' && `Set Subject for ${selectedRecipientIds.size} Candidates`}
                                        {bulkActionModal.actionType === 'BODY' && `Set Message Body for ${selectedRecipientIds.size} Candidates`}
                                        {bulkActionModal.actionType === 'ATTACHMENT' && `Attach File to ${selectedRecipientIds.size} Candidates`}
                                    </h3>
                                </div>
                                <button
                                    onClick={() => setBulkActionModal(prev => ({ ...prev, isOpen: false }))}
                                    className="p-1 text-white/50 hover:text-white cursor-pointer"
                                >
                                    <X size={18} />
                                </button>
                            </div>

                            <p className="text-xs text-slate-400">
                                This will update the content for all {selectedRecipientIds.size} selected candidates at once.
                            </p>

                            {/* Dynamic Tag Value Input */}
                            {bulkActionModal.actionType === 'TAG' && (
                                <div>
                                    <label className="text-[10px] font-black uppercase text-slate-400 block mb-1">
                                        Fixed Value for {`{{${bulkActionModal.tagKey}}}`}
                                    </label>
                                    <input
                                        type="text"
                                        value={bulkActionModal.value}
                                        onChange={e => setBulkActionModal(prev => ({ ...prev, value: e.target.value }))}
                                        placeholder={`e.g. Auditorium A or https://meet.google.com/xyz`}
                                        autoFocus
                                        className="w-full bg-slate-950/60 border border-white/15 rounded-xl px-3.5 py-2.5 text-white font-bold text-xs outline-none focus:border-brand-cyan"
                                    />
                                </div>
                            )}

                            {/* Variable Tags bar for Subject/Body */}
                            {['SUBJECT', 'BODY'].includes(bulkActionModal.actionType) && (
                                <div className="flex flex-wrap gap-1 p-2 bg-slate-950/40 border border-white/10 rounded-xl">
                                    {availableTags.slice(0, 8).map(item => (
                                        <button
                                            key={item.tag}
                                            type="button"
                                            onClick={() => setBulkActionModal(prev => ({
                                                ...prev,
                                                value: (prev.value ? prev.value + ' ' : '') + item.tag
                                            }))}
                                            className="px-2 py-0.5 rounded bg-white/5 hover:bg-brand-cyan/20 text-[10px] font-mono text-white/70 hover:text-brand-cyan border border-white/10 cursor-pointer"
                                        >
                                            {item.tag}
                                        </button>
                                    ))}
                                </div>
                            )}

                            {/* Content Input for Subject */}
                            {bulkActionModal.actionType === 'SUBJECT' && (
                                <input
                                    type="text"
                                    value={bulkActionModal.value}
                                    onChange={e => setBulkActionModal(prev => ({ ...prev, value: e.target.value }))}
                                    placeholder="e.g. Schedule Update for {{name}}"
                                    className="w-full bg-slate-950/60 border border-white/15 rounded-xl px-3.5 py-2.5 text-white font-bold text-xs outline-none focus:border-brand-cyan"
                                />
                            )}

                            {/* Content Input for Body */}
                            {bulkActionModal.actionType === 'BODY' && (
                                <textarea
                                    rows={5}
                                    value={bulkActionModal.value}
                                    onChange={e => setBulkActionModal(prev => ({ ...prev, value: e.target.value }))}
                                    placeholder="Write message with {{name}}, {{email}}..."
                                    className="w-full bg-slate-950/60 border border-white/15 rounded-xl p-3 text-white text-xs outline-none focus:border-brand-cyan leading-relaxed"
                                />
                            )}

                            {/* Attachment Mode */}
                            {bulkActionModal.actionType === 'ATTACHMENT' && (
                                <div>
                                    <input
                                        ref={bulkActionFileInputRef}
                                        type="file"
                                        multiple
                                        onChange={e => {
                                            const files = Array.from(e.target.files || []);
                                            files.forEach(file => {
                                                const reader = new FileReader();
                                                reader.onload = () => {
                                                    const base64Data = reader.result.split(',')[1];
                                                    const formattedSize = file.size > 1024 * 1024
                                                        ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
                                                        : `${Math.round(file.size / 1024)} KB`;
                                                    setBulkActionModal(prev => ({
                                                        ...prev,
                                                        files: [
                                                            ...prev.files.filter(f => f.filename !== file.name),
                                                            {
                                                                filename: file.name,
                                                                size: file.size,
                                                                formattedSize,
                                                                contentType: file.type || 'application/octet-stream',
                                                                content: base64Data,
                                                                isBase64: true
                                                            }
                                                        ]
                                                    }));
                                                };
                                                reader.readAsDataURL(file);
                                            });
                                        }}
                                        className="hidden"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => bulkActionFileInputRef.current?.click()}
                                        className="w-full border-2 border-dashed border-white/15 hover:border-brand-cyan/50 rounded-2xl p-6 text-center cursor-pointer transition-all bg-white/[0.02]"
                                    >
                                        <Paperclip size={24} className="text-brand-cyan mx-auto mb-2" />
                                        <p className="text-xs font-bold text-white">Click to Select File(s)</p>
                                        <p className="text-[10px] text-slate-400 mt-1">Files will be attached to all {selectedRecipientIds.size} candidates.</p>
                                    </button>
                                    {bulkActionModal.files.length > 0 && (
                                        <div className="mt-2 space-y-1">
                                            {bulkActionModal.files.map(f => (
                                                <div key={f.filename} className="flex justify-between items-center p-2 rounded-xl bg-white/5 text-xs text-white">
                                                    <span>{f.filename} ({f.formattedSize})</span>
                                                    <button
                                                        type="button"
                                                        onClick={() => setBulkActionModal(prev => ({
                                                            ...prev,
                                                            files: prev.files.filter(item => item.filename !== f.filename)
                                                        }))}
                                                        className="text-white/40 hover:text-rose-400 cursor-pointer"
                                                    >
                                                        <X size={12} />
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}

                            <div className="flex gap-3 pt-2">
                                <button
                                    type="button"
                                    onClick={() => setBulkActionModal(prev => ({ ...prev, isOpen: false }))}
                                    className="flex-1 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold cursor-pointer"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        const { actionType, tagKey, value, files } = bulkActionModal;
                                        setRecipients(prev => prev.map(r => {
                                            if (!selectedRecipientIds.has(r.id)) return r;
                                            if (actionType === 'TAG') {
                                                return setRecipientDynamicValue(r, tagKey, value);
                                            } else if (actionType === 'SUBJECT') {
                                                return { ...r, customSubject: value };
                                            } else if (actionType === 'BODY') {
                                                return { ...r, customBody: value };
                                            } else if (actionType === 'ATTACHMENT') {
                                                const existing = r.customAttachments || [];
                                                const combined = [...existing];
                                                files.forEach(f => {
                                                    if (!combined.some(c => c.filename === f.filename)) combined.push(f);
                                                });
                                                return { ...r, customAttachments: combined };
                                            }
                                            return r;
                                        }));
                                        setBulkActionModal(prev => ({ ...prev, isOpen: false }));
                                    }}
                                    className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-brand-cyan to-blue-500 text-brand-dark text-xs font-black cursor-pointer hover:opacity-95 shadow-md shadow-brand-cyan/20"
                                >
                                    Apply to {selectedRecipientIds.size} Candidates &rarr;
                                </button>
                            </div>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>

            {/* ══════════════════════════════════════════════════════
                MODAL 8: CREATE CUSTOM DYNAMIC TAG MODAL (With Type & Step Generation)
            ══════════════════════════════════════════════════════ */}
            <AnimatePresence>
                {createTagModalOpen && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            className="glass-card bg-slate-900/95 border border-white/15 rounded-3xl max-w-lg w-full p-6 sm:p-7 shadow-2xl space-y-4 backdrop-blur-2xl"
                        >
                            <div className="flex items-center justify-between pb-3 border-b border-white/10">
                                <div className="flex items-center gap-2">
                                    <Tag size={18} className="text-brand-cyan" />
                                    <h3 className="text-lg font-black text-white">Create Dynamic Tag</h3>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setCreateTagModalOpen(false)}
                                    className="p-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 hover:text-white cursor-pointer"
                                >
                                    <X size={18} />
                                </button>
                            </div>

                            <form onSubmit={handleCreateCustomTag} className="space-y-4">
                                {/* Tag Name Input */}
                                <div>
                                    <label className="text-[10px] font-black uppercase tracking-wider text-slate-400 block mb-1">
                                        Tag Name
                                    </label>
                                    <input
                                        type="text"
                                        value={newTagName}
                                        onChange={e => setNewTagName(e.target.value)}
                                        placeholder="e.g. Interview Slot, Desk No, Seat Number"
                                        autoFocus
                                        className="w-full bg-slate-950/60 border border-white/15 rounded-xl px-3.5 py-2.5 text-xs text-white font-bold outline-none focus:border-brand-cyan"
                                    />
                                    {newTagName.trim() && (
                                        <p className="text-[11px] text-slate-400 font-mono mt-1">
                                            Generates variable: <strong className="text-brand-cyan font-bold">{`{{${newTagName.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '')}}}`}</strong>
                                        </p>
                                    )}
                                </div>

                                {/* Auto-Fill Type Selector */}
                                <div>
                                    <label className="text-[10px] font-black uppercase tracking-wider text-slate-400 block mb-1.5">
                                        Auto-Fill Generation Type
                                    </label>
                                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 p-1 bg-white/5 rounded-xl border border-white/10 text-xs font-bold">
                                        {[
                                            { id: 'TIME', label: '⏰ Time' },
                                            { id: 'LINK', label: '🔗 Link' },
                                            { id: 'STATUS', label: '✨ Status' },
                                            { id: 'NUMBER', label: '🔢 Sequence' },
                                            { id: 'DATE', label: '📅 Date' },
                                            { id: 'TEXT', label: '🔤 Text' }
                                        ].map(t => (
                                            <button
                                                key={t.id}
                                                type="button"
                                                onClick={() => {
                                                    setNewTagGenType(t.id);
                                                    if (t.id === 'LINK' && !newTagStartPattern) {
                                                        setNewTagStartPattern('https://meet.google.com/room-{n}');
                                                    } else if (t.id === 'STATUS' && !newTagFixedValue) {
                                                        setNewTagFixedValue('Shortlisted');
                                                    }
                                                }}
                                                className={`py-1.5 px-1.5 rounded-lg text-center cursor-pointer transition-all text-[11px] ${
                                                    (newTagGenType === t.id || (t.id === 'TEXT' && newTagGenType === 'FIXED'))
                                                        ? 'bg-brand-cyan text-brand-dark font-black shadow-xs'
                                                        : 'text-white/60 hover:text-white'
                                                }`}
                                            >
                                                {t.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {/* Dynamic Step Controls based on Type */}
                                {newTagGenType === 'TIME' && (
                                    <div className="p-3.5 bg-slate-950/40 rounded-2xl border border-white/10 space-y-3 text-xs">
                                        <div className="grid grid-cols-2 gap-3">
                                            <div>
                                                <label className="text-[10px] text-slate-400 uppercase font-bold block mb-1">
                                                    Start Time
                                                </label>
                                                <input
                                                    type="text"
                                                    value={newTagStartTime}
                                                    onChange={e => {
                                                        const val = e.target.value;
                                                        const parsed = parseFlexibleTime(val);
                                                        setNewTagStartTime(val);
                                                        if (parsed.detectedStep) setNewTagStepMinutes(parsed.detectedStep);
                                                        if (parsed.isRange) setNewTagIncludeEndTime(true);
                                                    }}
                                                    placeholder="e.g. 10:00 AM or 10:00 AM - 10:15 AM"
                                                    className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white font-mono font-bold text-xs outline-none focus:border-brand-cyan"
                                                />
                                            </div>
                                            <div>
                                                <label className="text-[10px] text-slate-400 uppercase font-bold block mb-1">
                                                    Step (Minutes)
                                                </label>
                                                <input
                                                    type="number"
                                                    min="1"
                                                    max="240"
                                                    value={newTagStepMinutes}
                                                    onChange={e => setNewTagStepMinutes(parseInt(e.target.value) || 15)}
                                                    className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white font-mono font-bold text-xs outline-none focus:border-brand-cyan"
                                                />
                                            </div>
                                        </div>

                                        {/* Quick Step Preset Buttons */}
                                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                            <span className="text-[10px] text-slate-400 mr-1">Quick Steps:</span>
                                            {[10, 15, 20, 30, 45, 60].map(m => (
                                                <button
                                                    key={m}
                                                    type="button"
                                                    onClick={() => setNewTagStepMinutes(m)}
                                                    className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-all cursor-pointer ${
                                                        newTagStepMinutes === m
                                                            ? 'bg-brand-cyan/20 border-brand-cyan text-brand-cyan'
                                                            : 'bg-white/5 border-white/10 text-white/60 hover:text-white'
                                                    }`}
                                                >
                                                    +{m}m
                                                </button>
                                            ))}
                                        </div>

                                        <div className="flex items-center justify-between pt-2 border-t border-white/5">
                                            <label className="text-[11px] text-slate-300 font-bold flex items-center gap-2 cursor-pointer">
                                                <input
                                                    type="checkbox"
                                                    checked={Boolean(newTagIncludeEndTime)}
                                                    onChange={e => setNewTagIncludeEndTime(e.target.checked)}
                                                    className="rounded border-white/20 bg-white/5 text-brand-cyan"
                                                />
                                                <span>Include End-Time Range (e.g. 10:00 AM - 10:15 AM)</span>
                                            </label>
                                            <button
                                                type="button"
                                                onClick={() => setNewTagIs12h(prev => !prev)}
                                                className="text-[10px] text-brand-cyan font-bold font-mono px-2 py-0.5 rounded bg-brand-cyan/10 hover:bg-brand-cyan/20 border border-brand-cyan/20 cursor-pointer"
                                            >
                                                {newTagIs12h ? '12h AM/PM' : '24h Military'}
                                            </button>
                                        </div>
                                    </div>
                                )}

                                {newTagGenType === 'LINK' && (
                                    <div className="p-3.5 bg-slate-950/40 rounded-2xl border border-white/10 space-y-3 text-xs">
                                        <div>
                                            <div className="flex items-center justify-between mb-1">
                                                <label className="text-[10px] text-slate-400 uppercase font-bold">
                                                    Meeting URL / Pattern
                                                </label>
                                                <span className="text-[10px] text-brand-cyan font-mono">Use {'{n}'} to auto-increment room number</span>
                                            </div>
                                            <input
                                                type="text"
                                                value={newTagStartPattern}
                                                onChange={e => setNewTagStartPattern(e.target.value)}
                                                placeholder="e.g. https://meet.google.com/room-{n}"
                                                className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none focus:border-brand-cyan"
                                            />
                                        </div>
                                        <div className="grid grid-cols-2 gap-3 items-center">
                                            <div>
                                                <label className="text-[10px] text-slate-400 uppercase font-bold block mb-1">
                                                    Step Increment ({'{n}'})
                                                </label>
                                                <input
                                                    type="number"
                                                    min="1"
                                                    value={newTagStepNumber}
                                                    onChange={e => setNewTagStepNumber(parseInt(e.target.value) || 1)}
                                                    className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white font-mono font-bold text-xs outline-none focus:border-brand-cyan"
                                                />
                                            </div>
                                            <div>
                                                <span className="text-[10px] text-slate-400 block mb-1">Presets:</span>
                                                <div className="flex gap-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => setNewTagStartPattern('https://meet.google.com/ddu-aws-{n}')}
                                                        className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] text-brand-cyan font-bold cursor-pointer"
                                                    >
                                                        Google Meet
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => setNewTagStartPattern('https://zoom.us/j/908123{n}')}
                                                        className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] text-blue-400 font-bold cursor-pointer"
                                                    >
                                                        Zoom
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {newTagGenType === 'STATUS' && (
                                    <div className="p-3.5 bg-slate-950/40 rounded-2xl border border-white/10 space-y-3 text-xs">
                                        <div>
                                            <label className="text-[10px] text-slate-400 uppercase font-bold block mb-1">
                                                Status Value
                                            </label>
                                            <input
                                                type="text"
                                                value={newTagFixedValue || newTagStartPattern}
                                                onChange={e => {
                                                    setNewTagFixedValue(e.target.value);
                                                    setNewTagStartPattern(e.target.value);
                                                }}
                                                placeholder="e.g. Shortlisted, Round 1, Selected"
                                                className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white text-xs outline-none focus:border-brand-cyan"
                                            />
                                        </div>
                                        <div>
                                            <span className="text-[10px] text-slate-400 block mb-1.5">Pipeline Presets:</span>
                                            <div className="flex flex-wrap gap-1.5">
                                                {['Shortlisted', 'Interview Scheduled', 'Round 1', 'Round 2', 'Selected', 'Under Review'].map(st => (
                                                    <button
                                                        key={st}
                                                        type="button"
                                                        onClick={() => {
                                                            setNewTagFixedValue(st);
                                                            setNewTagStartPattern(st);
                                                        }}
                                                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all cursor-pointer ${
                                                            (newTagFixedValue === st || newTagStartPattern === st)
                                                                ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                                                                : 'bg-white/5 border-white/10 text-white/70 hover:text-white'
                                                        }`}
                                                    >
                                                        {st}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {newTagGenType === 'NUMBER' && (
                                    <div className="p-3.5 bg-slate-950/40 rounded-2xl border border-white/10 space-y-3 text-xs">
                                        <div className="grid grid-cols-2 gap-3">
                                            <div>
                                                <label className="text-[10px] text-slate-400 uppercase font-bold block mb-1">
                                                    Start Pattern / Prefix
                                                </label>
                                                <input
                                                    type="text"
                                                    value={newTagStartPattern}
                                                    onChange={e => setNewTagStartPattern(e.target.value)}
                                                    placeholder="Desk-101 or 1"
                                                    className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white font-mono font-bold text-xs outline-none focus:border-brand-cyan"
                                                />
                                            </div>
                                            <div>
                                                <label className="text-[10px] text-slate-400 uppercase font-bold block mb-1">
                                                    Step Increment
                                                </label>
                                                <input
                                                    type="number"
                                                    min="1"
                                                    value={newTagStepNumber}
                                                    onChange={e => setNewTagStepNumber(parseInt(e.target.value) || 1)}
                                                    className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white font-mono font-bold text-xs outline-none focus:border-brand-cyan"
                                                />
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {newTagGenType === 'DATE' && (
                                    <div className="p-3.5 bg-slate-950/40 rounded-2xl border border-white/10 space-y-3 text-xs">
                                        <div className="grid grid-cols-2 gap-3">
                                            <div>
                                                <label className="text-[10px] text-slate-400 uppercase font-bold block mb-1">
                                                    Start Date
                                                </label>
                                                <input
                                                    type="date"
                                                    value={newTagStartDate}
                                                    onChange={e => setNewTagStartDate(e.target.value)}
                                                    className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none focus:border-brand-cyan"
                                                />
                                            </div>
                                            <div>
                                                <label className="text-[10px] text-slate-400 uppercase font-bold block mb-1">
                                                    Step (Days)
                                                </label>
                                                <input
                                                    type="number"
                                                    min="1"
                                                    value={newTagStepDays}
                                                    onChange={e => setNewTagStepDays(parseInt(e.target.value) || 1)}
                                                    className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white font-mono font-bold text-xs outline-none focus:border-brand-cyan"
                                                />
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {(newTagGenType === 'TEXT' || newTagGenType === 'FIXED') && (
                                    <div className="p-3.5 bg-slate-950/40 rounded-2xl border border-white/10 space-y-3 text-xs">
                                        <div>
                                            <div className="flex items-center justify-between mb-1">
                                                <label className="text-[10px] text-slate-400 uppercase font-bold">
                                                    Text Value or Pattern
                                                </label>
                                                <span className="text-[10px] text-brand-cyan font-mono">Supports {'{n}'} sequence</span>
                                            </div>
                                            <input
                                                type="text"
                                                value={newTagFixedValue || newTagStartPattern}
                                                onChange={e => {
                                                    setNewTagFixedValue(e.target.value);
                                                    setNewTagStartPattern(e.target.value);
                                                }}
                                                placeholder="e.g. Auditorium A, Room-{n}, or Custom Message"
                                                className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white text-xs outline-none focus:border-brand-cyan"
                                            />
                                        </div>
                                        {((newTagFixedValue || newTagStartPattern).includes('{n}') || /^(.*?)(\d+)$/.test(newTagFixedValue || newTagStartPattern)) && (
                                            <div>
                                                <label className="text-[10px] text-slate-400 uppercase font-bold block mb-1">
                                                    Step Increment
                                                </label>
                                                <input
                                                    type="number"
                                                    min="1"
                                                    value={newTagStepNumber}
                                                    onChange={e => setNewTagStepNumber(parseInt(e.target.value) || 1)}
                                                    className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white font-mono font-bold text-xs outline-none focus:border-brand-cyan"
                                                />
                                            </div>
                                        )}
                                    </div>
                                )}

                                {/* Interactive Live Sequence Preview */}
                                {recipients.length > 0 && (
                                    <div className="p-3 bg-white/5 rounded-2xl border border-white/10 text-xs space-y-1.5">
                                        <div className="flex items-center justify-between text-[11px] font-bold text-slate-400">
                                            <span>Live Step Preview ({recipients.length} Candidates):</span>
                                            <span className="text-brand-cyan font-mono text-[10px]">Auto-calculating</span>
                                        </div>
                                        <div className="space-y-1 font-mono text-[11px] max-h-24 overflow-y-auto pr-1">
                                            {recipients.slice(0, 4).map((r, idx) => {
                                                const previewVal = computeDynamicValue(newTagGenType, {
                                                    startTime: newTagStartTime,
                                                    stepMinutes: newTagStepMinutes,
                                                    is12h: newTagIs12h,
                                                    includeEndTime: newTagIncludeEndTime,
                                                    startPattern: newTagStartPattern,
                                                    stepNumber: newTagStepNumber,
                                                    startDate: newTagStartDate,
                                                    stepDays: newTagStepDays,
                                                    fixedValue: newTagFixedValue
                                                }, idx);
                                                return (
                                                    <div key={r.id || idx} className="flex justify-between items-center py-0.5 border-b border-white/5 last:border-0">
                                                        <span className="text-slate-400 truncate max-w-[160px]">
                                                            {idx + 1}. {r.name || r.email}
                                                        </span>
                                                        <strong className="text-brand-cyan font-bold">{previewVal}</strong>
                                                    </div>
                                                );
                                            })}
                                            {recipients.length > 4 && (
                                                <div className="text-[10px] text-slate-500 pt-0.5 text-center">
                                                    ... and automatically continues for all {recipients.length} candidates
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                )}

                                <div className="flex gap-3 pt-2">
                                    <button
                                        type="button"
                                        onClick={() => setCreateTagModalOpen(false)}
                                        className="flex-1 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold cursor-pointer"
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        type="submit"
                                        disabled={!newTagName.trim()}
                                        className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-brand-cyan to-blue-500 hover:opacity-90 disabled:opacity-40 text-brand-dark font-black text-xs transition-all shadow-md shadow-brand-cyan/20 cursor-pointer disabled:cursor-not-allowed"
                                    >
                                        Create & Auto-Fill &rarr;
                                    </button>
                                </div>
                            </form>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>

            {/* ══════════════════════════════════════════════════════
                MODAL 9: UNIVERSAL STEP & AUTO-FILL GENERATOR (For Any Dynamic Tag)
            ══════════════════════════════════════════════════════ */}
            <AnimatePresence>
                {stepGenModal.isOpen && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            className="glass-card bg-slate-900/95 border border-white/15 rounded-3xl max-w-lg w-full p-6 sm:p-7 shadow-2xl space-y-4 backdrop-blur-2xl"
                        >
                            <div className="flex items-center justify-between pb-3 border-b border-white/10">
                                <div className="flex items-center gap-2">
                                    <Zap size={18} className="text-purple-400" />
                                    <h3 className="text-lg font-black text-white">
                                        Step Generator for {`{{${stepGenModal.tagKey}}}`}
                                    </h3>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setStepGenModal(prev => ({ ...prev, isOpen: false }))}
                                    className="p-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 hover:text-white cursor-pointer"
                                >
                                    <X size={18} />
                                </button>
                            </div>

                            <p className="text-xs text-slate-400">
                                Automatically calculate and update values for each recipient using an interval step.
                            </p>

                            {/* Target Tag Selector Dropdown */}
                            <div className="flex items-center justify-between gap-2 p-2.5 bg-slate-950/40 rounded-xl border border-white/10 text-xs">
                                <div className="flex items-center gap-2">
                                    <Tag size={13} className="text-purple-400" />
                                    <span className="text-[10px] font-black uppercase text-slate-400">Target Tag:</span>
                                    <select
                                        value={stepGenModal.tagKey}
                                        onChange={e => {
                                            const newK = e.target.value;
                                            const existing = customTags.find(t => t.key === newK);
                                            const existingCfg = existing?.config || {};
                                            setStepGenModal(prev => ({
                                                ...prev,
                                                tagKey: newK,
                                                type: existing?.type || prev.type,
                                                startTime: existingCfg.startTime || prev.startTime,
                                                stepMinutes: existingCfg.stepMinutes || prev.stepMinutes,
                                                is12h: existingCfg.is12h !== undefined ? existingCfg.is12h : prev.is12h,
                                                includeEndTime: existingCfg.includeEndTime !== undefined ? existingCfg.includeEndTime : prev.includeEndTime,
                                                startPattern: existingCfg.startPattern || prev.startPattern,
                                                startDate: existingCfg.startDate || prev.startDate,
                                                fixedValue: existingCfg.fixedValue || prev.fixedValue
                                            }));
                                        }}
                                        className="bg-slate-900 text-brand-cyan border border-white/20 rounded-lg px-2 py-1 text-xs font-mono font-bold outline-none cursor-pointer"
                                    >
                                        {availableTags.map(t => (
                                            <option key={t.key} value={t.key}>{t.tag} ({t.label})</option>
                                        ))}
                                    </select>
                                </div>
                                <span className="text-[10px] text-slate-400 hidden sm:inline">
                                    Auto-updates all recipients
                                </span>
                            </div>

                            {/* Scope Selector: All vs Selected */}
                            <div className="flex p-1 bg-white/5 rounded-xl border border-white/10 text-xs font-bold">
                                <button
                                    type="button"
                                    onClick={() => setStepGenModal(prev => ({ ...prev, targetScope: 'ALL' }))}
                                    className={`flex-1 py-1.5 rounded-lg text-center cursor-pointer transition-all ${
                                        stepGenModal.targetScope === 'ALL'
                                            ? 'bg-purple-500 text-white font-black shadow-xs'
                                            : 'text-white/60 hover:text-white'
                                    }`}
                                >
                                    All Candidates ({recipients.length})
                                </button>
                                <button
                                    type="button"
                                    disabled={selectedRecipientIds.size === 0}
                                    onClick={() => setStepGenModal(prev => ({ ...prev, targetScope: 'SELECTED' }))}
                                    className={`flex-1 py-1.5 rounded-lg text-center cursor-pointer transition-all disabled:opacity-30 disabled:cursor-not-allowed ${
                                        stepGenModal.targetScope === 'SELECTED'
                                            ? 'bg-purple-500 text-white font-black shadow-xs'
                                            : 'text-white/60 hover:text-white'
                                    }`}
                                >
                                    Selected Only ({selectedRecipientIds.size})
                                </button>
                            </div>

                            {/* Generator Type Selector */}
                            <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 p-1 bg-white/5 rounded-xl border border-white/10 text-xs font-bold">
                                {[
                                    { id: 'TIME', label: '⏰ Time' },
                                    { id: 'LINK', label: '🔗 Link' },
                                    { id: 'STATUS', label: '✨ Status' },
                                    { id: 'NUMBER', label: '🔢 Sequence' },
                                    { id: 'DATE', label: '📅 Date' },
                                    { id: 'TEXT', label: '🔤 Text' }
                                ].map(t => (
                                    <button
                                        key={t.id}
                                        type="button"
                                        onClick={() => {
                                            setStepGenModal(prev => {
                                                const next = { ...prev, type: t.id };
                                                if (t.id === 'LINK' && !next.startPattern) {
                                                    next.startPattern = 'https://meet.google.com/room-{n}';
                                                } else if (t.id === 'STATUS' && !next.fixedValue) {
                                                    next.fixedValue = 'Shortlisted';
                                                }
                                                return next;
                                            });
                                        }}
                                        className={`py-1.5 px-1.5 rounded-lg text-center cursor-pointer transition-all text-[11px] ${
                                            (stepGenModal.type === t.id || (t.id === 'TEXT' && stepGenModal.type === 'FIXED'))
                                                ? 'bg-purple-500 text-white font-black shadow-xs'
                                                : 'text-white/60 hover:text-white'
                                        }`}
                                    >
                                        {t.label}
                                    </button>
                                ))}
                            </div>

                            {/* Configuration Inputs */}
                            {stepGenModal.type === 'TIME' && (
                                <div className="p-3.5 bg-slate-950/40 rounded-2xl border border-white/10 space-y-3 text-xs">
                                    <div className="grid grid-cols-2 gap-3">
                                        <div>
                                            <label className="text-[10px] text-slate-400 uppercase font-bold block mb-1">
                                                Start Time
                                            </label>
                                            <input
                                                type="text"
                                                value={stepGenModal.startTime}
                                                onChange={e => {
                                                    const val = e.target.value;
                                                    const parsed = parseFlexibleTime(val);
                                                    setStepGenModal(prev => ({
                                                        ...prev,
                                                        startTime: val,
                                                        ...(parsed.detectedStep ? { stepMinutes: parsed.detectedStep } : {}),
                                                        ...(parsed.isRange ? { includeEndTime: true } : {})
                                                    }));
                                                }}
                                                placeholder="e.g. 10:00 AM or 10:00 AM - 10:15 AM"
                                                className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white font-mono font-bold text-xs outline-none focus:border-purple-400"
                                            />
                                        </div>
                                        <div>
                                            <label className="text-[10px] text-slate-400 uppercase font-bold block mb-1">
                                                Step (Minutes)
                                            </label>
                                            <input
                                                type="number"
                                                min="1"
                                                max="240"
                                                value={stepGenModal.stepMinutes}
                                                onChange={e => setStepGenModal(prev => ({ ...prev, stepMinutes: parseInt(e.target.value) || 15 }))}
                                                className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white font-mono font-bold text-xs outline-none focus:border-purple-400"
                                            />
                                        </div>
                                    </div>

                                    {/* Presets */}
                                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                        <span className="text-[10px] text-slate-400 mr-1">Presets:</span>
                                        {[10, 15, 20, 30, 45, 60].map(m => (
                                            <button
                                                key={m}
                                                type="button"
                                                onClick={() => setStepGenModal(prev => ({ ...prev, stepMinutes: m }))}
                                                className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-all cursor-pointer ${
                                                    stepGenModal.stepMinutes === m
                                                        ? 'bg-purple-500/30 border-purple-400 text-purple-200'
                                                        : 'bg-white/5 border-white/10 text-white/60 hover:text-white'
                                                }`}
                                            >
                                                +{m}m
                                            </button>
                                        ))}
                                    </div>

                                    <div className="flex items-center justify-between pt-2 border-t border-white/5">
                                        <label className="text-[11px] text-slate-300 font-bold flex items-center gap-2 cursor-pointer">
                                            <input
                                                type="checkbox"
                                                checked={Boolean(stepGenModal.includeEndTime)}
                                                onChange={e => setStepGenModal(prev => ({ ...prev, includeEndTime: e.target.checked }))}
                                                className="rounded border-white/20 bg-white/5 text-purple-400"
                                            />
                                            <span>Include End-Time Range (e.g. 10:00 AM - 10:15 AM)</span>
                                        </label>
                                        <button
                                            type="button"
                                            onClick={() => setStepGenModal(prev => ({ ...prev, is12h: !prev.is12h }))}
                                            className="text-[10px] text-purple-300 font-bold font-mono px-2 py-0.5 rounded bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/20 cursor-pointer"
                                        >
                                            {stepGenModal.is12h ? '12h AM/PM' : '24h Military'}
                                        </button>
                                    </div>
                                </div>
                            )}

                            {stepGenModal.type === 'LINK' && (
                                <div className="p-3.5 bg-slate-950/40 rounded-2xl border border-white/10 space-y-3 text-xs">
                                    <div>
                                        <div className="flex items-center justify-between mb-1">
                                            <label className="text-[10px] text-slate-400 uppercase font-bold">
                                                Meeting URL / Pattern
                                            </label>
                                            <span className="text-[10px] text-purple-300 font-mono">Use {'{n}'} for auto-incrementing numbers</span>
                                        </div>
                                        <input
                                            type="text"
                                            value={stepGenModal.startPattern}
                                            onChange={e => setStepGenModal(prev => ({ ...prev, startPattern: e.target.value }))}
                                            placeholder="e.g. https://meet.google.com/room-{n}"
                                            className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none focus:border-purple-400"
                                        />
                                    </div>
                                    <div className="grid grid-cols-2 gap-3 items-center">
                                        <div>
                                            <label className="text-[10px] text-slate-400 uppercase font-bold block mb-1">
                                                Step Increment ({'{n}'})
                                            </label>
                                            <input
                                                type="number"
                                                min="1"
                                                value={stepGenModal.stepNumber}
                                                onChange={e => setStepGenModal(prev => ({ ...prev, stepNumber: parseInt(e.target.value) || 1 }))}
                                                className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white font-mono font-bold text-xs outline-none focus:border-purple-400"
                                            />
                                        </div>
                                        <div>
                                            <span className="text-[10px] text-slate-400 block mb-1">Presets:</span>
                                            <div className="flex gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => setStepGenModal(prev => ({ ...prev, startPattern: 'https://meet.google.com/ddu-aws-{n}' }))}
                                                    className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] text-brand-cyan font-bold cursor-pointer"
                                                >
                                                    Google Meet
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setStepGenModal(prev => ({ ...prev, startPattern: 'https://zoom.us/j/908123{n}' }))}
                                                    className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] text-purple-300 font-bold cursor-pointer"
                                                >
                                                    Zoom
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}

                            {stepGenModal.type === 'STATUS' && (
                                <div className="p-3.5 bg-slate-950/40 rounded-2xl border border-white/10 space-y-3 text-xs">
                                    <div>
                                        <label className="text-[10px] text-slate-400 uppercase font-bold block mb-1">
                                            Status Value
                                        </label>
                                        <input
                                            type="text"
                                            value={stepGenModal.fixedValue || stepGenModal.startPattern}
                                            onChange={e => setStepGenModal(prev => ({ ...prev, fixedValue: e.target.value, startPattern: e.target.value }))}
                                            placeholder="e.g. Shortlisted, Round 1, Selected"
                                            className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white text-xs outline-none focus:border-purple-400"
                                        />
                                    </div>
                                    <div>
                                        <span className="text-[10px] text-slate-400 block mb-1.5">Pipeline Presets:</span>
                                        <div className="flex flex-wrap gap-1.5">
                                            {['Shortlisted', 'Interview Scheduled', 'Round 1', 'Round 2', 'Selected', 'Under Review'].map(st => (
                                                <button
                                                    key={st}
                                                    type="button"
                                                    onClick={() => setStepGenModal(prev => ({ ...prev, fixedValue: st, startPattern: st }))}
                                                    className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all cursor-pointer ${
                                                        (stepGenModal.fixedValue === st || stepGenModal.startPattern === st)
                                                            ? 'bg-purple-500/20 border-purple-400 text-purple-200'
                                                            : 'bg-white/5 border-white/10 text-white/70 hover:text-white'
                                                    }`}
                                                >
                                                    {st}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            )}

                            {stepGenModal.type === 'NUMBER' && (
                                <div className="p-3.5 bg-slate-950/40 rounded-2xl border border-white/10 space-y-3 text-xs">
                                    <div className="grid grid-cols-2 gap-3">
                                        <div>
                                            <label className="text-[10px] text-slate-400 uppercase font-bold block mb-1">
                                                Start Pattern / Prefix
                                            </label>
                                            <input
                                                type="text"
                                                value={stepGenModal.startPattern}
                                                onChange={e => setStepGenModal(prev => ({ ...prev, startPattern: e.target.value }))}
                                                placeholder="Desk-101 or 1"
                                                className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white font-mono font-bold text-xs outline-none focus:border-purple-400"
                                            />
                                        </div>
                                        <div>
                                            <label className="text-[10px] text-slate-400 uppercase font-bold block mb-1">
                                                Step Increment
                                            </label>
                                            <input
                                                type="number"
                                                min="1"
                                                value={stepGenModal.stepNumber}
                                                onChange={e => setStepGenModal(prev => ({ ...prev, stepNumber: parseInt(e.target.value) || 1 }))}
                                                className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white font-mono font-bold text-xs outline-none focus:border-purple-400"
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}

                            {stepGenModal.type === 'DATE' && (
                                <div className="p-3.5 bg-slate-950/40 rounded-2xl border border-white/10 space-y-3 text-xs">
                                    <div className="grid grid-cols-2 gap-3">
                                        <div>
                                            <label className="text-[10px] text-slate-400 uppercase font-bold block mb-1">
                                                Start Date
                                            </label>
                                            <input
                                                type="date"
                                                value={stepGenModal.startDate}
                                                onChange={e => setStepGenModal(prev => ({ ...prev, startDate: e.target.value }))}
                                                className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none focus:border-purple-400"
                                            />
                                        </div>
                                        <div>
                                            <label className="text-[10px] text-slate-400 uppercase font-bold block mb-1">
                                                Step (Days)
                                            </label>
                                            <input
                                                type="number"
                                                min="1"
                                                value={stepGenModal.stepDays}
                                                onChange={e => setStepGenModal(prev => ({ ...prev, stepDays: parseInt(e.target.value) || 1 }))}
                                                className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white font-mono font-bold text-xs outline-none focus:border-purple-400"
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}

                            {(stepGenModal.type === 'TEXT' || stepGenModal.type === 'FIXED') && (
                                <div className="p-3.5 bg-slate-950/40 rounded-2xl border border-white/10 space-y-3 text-xs">
                                    <div>
                                        <div className="flex items-center justify-between mb-1">
                                            <label className="text-[10px] text-slate-400 uppercase font-bold">
                                                Text Value or Pattern
                                            </label>
                                            <span className="text-[10px] text-purple-300 font-mono">Supports {'{n}'} sequence</span>
                                        </div>
                                        <input
                                            type="text"
                                            value={stepGenModal.fixedValue || stepGenModal.startPattern}
                                            onChange={e => setStepGenModal(prev => ({ ...prev, fixedValue: e.target.value, startPattern: e.target.value }))}
                                            placeholder="e.g. Auditorium A, Room-{n}, or Custom Message"
                                            className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white text-xs outline-none focus:border-purple-400"
                                        />
                                    </div>
                                    {((stepGenModal.fixedValue || stepGenModal.startPattern).includes('{n}') || /^(.*?)(\d+)$/.test(stepGenModal.fixedValue || stepGenModal.startPattern)) && (
                                        <div>
                                            <label className="text-[10px] text-slate-400 uppercase font-bold block mb-1">
                                                Step Increment
                                            </label>
                                            <input
                                                type="number"
                                                min="1"
                                                value={stepGenModal.stepNumber}
                                                onChange={e => setStepGenModal(prev => ({ ...prev, stepNumber: parseInt(e.target.value) || 1 }))}
                                                className="w-full bg-slate-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-white font-mono font-bold text-xs outline-none focus:border-purple-400"
                                            />
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Live Step Preview */}
                            <div className="p-3 bg-white/5 rounded-2xl border border-white/10 text-xs space-y-1.5">
                                <div className="flex items-center justify-between text-[11px] font-bold text-slate-400">
                                    <span>Calculated Sequence Preview:</span>
                                    <span className="text-purple-300 font-mono text-[10px]">Real-time Calculation</span>
                                </div>
                                <div className="space-y-1 font-mono text-[11px] max-h-24 overflow-y-auto pr-1">
                                    {recipients
                                        .filter(r => (stepGenModal.targetScope === 'ALL' || selectedRecipientIds.size === 0) || selectedRecipientIds.has(r.id))
                                        .slice(0, 4)
                                        .map((r, idx) => {
                                            const previewVal = computeDynamicValue(stepGenModal.type, stepGenModal, idx);
                                            return (
                                                <div key={r.id || idx} className="flex justify-between items-center py-0.5 border-b border-white/5 last:border-0">
                                                    <span className="text-slate-400 truncate max-w-[160px]">
                                                        {idx + 1}. {r.name || r.email}
                                                    </span>
                                                    <strong className="text-purple-300 font-bold">{previewVal}</strong>
                                                </div>
                                            );
                                        })}
                                </div>
                            </div>

                            <div className="flex gap-3 pt-2">
                                <button
                                    type="button"
                                    onClick={() => setStepGenModal(prev => ({ ...prev, isOpen: false }))}
                                    className="flex-1 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold cursor-pointer"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    onClick={handleApplySequenceModal}
                                    className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-purple-500 to-indigo-500 hover:opacity-95 text-white font-black text-xs transition-all shadow-md shadow-purple-500/20 cursor-pointer flex items-center justify-center gap-1.5"
                                >
                                    <Zap size={13} />
                                    <span>
                                        Update {`{{${stepGenModal.tagKey}}}`} in {(stepGenModal.targetScope === 'ALL' || selectedRecipientIds.size === 0) ? `${recipients.length} Candidates` : `${selectedRecipientIds.size} Selected`} &rarr;
                                    </span>
                                </button>
                            </div>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>

        </div>
    );
}
