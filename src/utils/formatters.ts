// ==========================================
// src/utils/formatters.ts
// ==========================================

import locationsData from './locations.json';

export function mapGender(gender: string | undefined | null): string {
    if (gender === 'male') return 'ຊາຍ';
    if (gender === 'female') return 'ຍິງ';
    return '________________';
}

export function mapMaritalStatus(status: string | undefined | null): string {
    if (!status) return '________________';

    // ໃຊ້ toLowerCase() ເພື່ອປ້ອງກັນກໍລະນີໜ້າບ້ານສົ່ງຕົວພິມໃຫຍ່ມາ (ເຊັ່ນ Single, Married)
    switch (status.toLowerCase()) {
        case 'single': return 'ໂສດ';
        case 'married': return 'ແຕ່ງງານແລ້ວ';
        case 'divorced': return 'ຢ່າຮ້າງ';
        case 'widowed': return 'ມ້າຍ'; // 🌟 ເພີ່ມໃໝ່
        default: return '________________';
    }
}

export function mapResidenceStatus(status: string | undefined | null): string {
    if (!status) return '________________';

    switch (status.toLowerCase()) {
        case 'own': return 'ເຮືອນຕົວເອງ';
        case 'rent': return 'ເຊົ່າ';
        case 'family': return 'ຢູ່ກັບຄອບຄົວ';
        case 'relatives': return 'ຢູ່ກັບພີ່ນ້ອງ'; // 🌟 ເພີ່ມໃໝ່
        case 'friends': return 'ຢູ່ກັບຫມູ່ເພື່ອນ'; // 🌟 ເພີ່ມໃໝ່
        case 'party_state_office': return 'ຢູ່ກັບພັກ,ລັດ/ຫ້ອງການ'; // 🌟 ເພີ່ມໃໝ່
        case 'other': return 'ອື່ນໆ'; // 🌟 ເພີ່ມໃໝ່
        default: return '________________';
    }
}

export function formatDate(dateStr: string | Date | null | undefined): string {
    if (!dateStr) return '___/___/____';
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) return '___/___/____';
    const day = date.getDate().toString().padStart(2, '0');
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const year = date.getFullYear();
    return `${day}/${month}/${year}`;
}

export function formatCurrency(amount: number | null | string | undefined): string {
    if (amount === null || amount === undefined || amount === '') return '___________';
    const num = typeof amount === 'string' ? parseFloat(amount) : amount;
    if (isNaN(num)) return '___________';

    // 🟢 ເພີ່ມ Options ເພື່ອບັງຄັບໃຫ້ມີທົດສະນິຍົມ 2 ຕຳແໜ່ງສະເໝີ
    return num.toLocaleString('en-US', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 0
    }) + ' ກີບ';
}

export function formatCurrencyV2(amount: number | null | string | undefined): string {
    if (amount === null || amount === undefined || amount === '') return '___________';
    const num = typeof amount === 'string' ? parseFloat(amount) : amount;
    if (isNaN(num)) return '___________';

    // 🟢 ເພີ່ມ Options ເພື່ອບັງຄັບໃຫ້ມີທົດສະນິຍົມ 2 ຕຳແໜ່ງສະເໝີ
    return num.toLocaleString('en-US', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 0
    });
}
// export function formatCurrency(amount: number | null | string | undefined): string {
//     if (amount === null || amount === undefined || amount === '') return '________________';
//     const num = typeof amount === 'string' ? parseFloat(amount) : amount;
//     if (isNaN(num)) return '________________';
//     return num.toLocaleString('lo-LA') + ' ກີບ';
// }

// export function formatCurrencyV2(amount: number | null | string | undefined): string {
//     if (amount === null || amount === undefined || amount === '') return '________________';
//     const num = typeof amount === 'string' ? parseFloat(amount) : amount;
//     if (isNaN(num)) return '________________';
//     return num.toLocaleString('lo-LA');
// }

export function getProductTypeName(type: string | number | null): string {
    // ปรับให้รองรับกรณี DB เก็บเป็น ID (เช่น 1, 2, 3) หรือเก็บเป็น String
    const typeStr = String(type).toLowerCase();
    const types: Record<string, string> = {
        'gold': 'ສິນຄ້າຄຳ', '1': 'ສິນຄ້າຄຳ',
        'general': 'ສິນຄ້າທົ່ວໄປ', '2': 'ສິນຄ້າທົ່ວໄປ',
        'motorcycle': 'ສິນຄ້າລົດຈັກ', '3': 'ສິນຄ້າລົດຈັກ'
    };
    return types[typeStr] || '________________';
}

export function fulladdress(address: string, districtId: string, provinceId: string) {
    // ດຶງຄ່າຈາກ JSON (ຖ້າບໍ່ມີໃຫ້ສົ່ງຄ່າວ່າງ ຫຼື 'ບໍ່ລະບຸ')
    const provinceName = (locationsData.provinces as Record<string, string>)[provinceId] || '';
    const districtName = (locationsData.districts as Record<string, string>)[districtId] || '';

    // ປະກອບເປັນ String ດຽວ
    return `${address}, ${districtName}, ${provinceName}`;
}

// src/utils/formatters.ts (ຫຼື ໄຟລ໌ utils ທີ່ທ່ານມີ)

export const normalizePhoneNumber = (phone: string | null | undefined): string => {
    if (!phone) return '';

    // ລຶບຊ່ອງຫວ່າງ, ຂີດ, ວົງເລັບ ແລະ ເຄື່ອງໝາຍບວກອອກກ່ອນ
    let cleanPhone = phone.replace(/[\s\-\+\(\)]/g, '');

    // ຕັດ Prefix ຍອດຮິດອອກ (ກວດຈາກຍາວໄປຫາສັ້ນ)
    if (cleanPhone.startsWith('020')) {
        cleanPhone = cleanPhone.substring(3);
    } else if (cleanPhone.startsWith('20')) {
        cleanPhone = cleanPhone.substring(2);
    } else if (cleanPhone.startsWith('030')) {
        cleanPhone = cleanPhone.substring(3);
    } else if (cleanPhone.startsWith('30')) {
        cleanPhone = cleanPhone.substring(2);
    }

    return cleanPhone;
};

// src/utils/formatters.ts

export const formatStandardPhoneNumber = (phone: string | null | undefined): string => {
    if (!phone) return '';

    // 1. ลบอักขระที่ไม่ใช่ตัวเลขออกให้หมด (ตัดช่องว่าง, -, +, (), ตัวอักษร)
    let cleanPhone = phone.replace(/\D/g, '');

    // 2. ลบ Prefix เก่าที่ผู้ใช้อาจจะพิมพ์ติดมาออกให้หมด ให้เหลือแค่เบอร์หลัก
    if (cleanPhone.startsWith('85620')) cleanPhone = cleanPhone.substring(5);
    else if (cleanPhone.startsWith('85630')) cleanPhone = cleanPhone.substring(5);
    else if (cleanPhone.startsWith('020')) cleanPhone = cleanPhone.substring(3);
    else if (cleanPhone.startsWith('20')) cleanPhone = cleanPhone.substring(2);
    else if (cleanPhone.startsWith('030')) cleanPhone = cleanPhone.substring(3);
    else if (cleanPhone.startsWith('30')) cleanPhone = cleanPhone.substring(2);

    // 3. ประกอบร่างใหม่ให้เป็นมาตรฐาน (Standardization)
    if (cleanPhone.length === 8) {
        return '020' + cleanPhone;
    } else if (cleanPhone.length === 7) {
        return '030' + cleanPhone;
    }

    // ถ้าเบอร์สั้นหรือยาวเกินไป (ผิดปกติ) ให้ส่งค่าเดิมกลับไปเพื่อให้ Validation ของ API เตะ Error
    return cleanPhone;
};

/**
 * 🌟 ປ່ຽນຄ່າວັນທີໃຫ້ປອດໄພ ປ້ອງກັນ Error Invalid Date ແລະ TS2769
 * ຮັບຄ່າ string, number, Date ຫຼຶ undefined/null 
 * ຄືນຄ່າ Date object ຫຼຶ null ຖ້າວັນທີບໍ່ຖືກຕ້ອງ
 */
export const parseSafeDate = (dateStr?: string | number | Date | null): Date | null => {
    if (dateStr === null || dateStr === undefined || dateStr === '') return null;

    const parsed = new Date(dateStr);
    // ກວດສອບວ່າປ່ຽນເປັນວັນທີສຳເລັດຫຼືບໍ່ (ຖ້າບໍ່ສຳເລັດ getTime() ຈະເປັນ NaN)
    return isNaN(parsed.getTime()) ? null : parsed;
};

/**
 * Safely parse a Date or DATEONLY string into local Date boundaries.
 * @param dateStr Date object or string (e.g., '2026-10-01')
 * @param boundary 'start' (00:00:00.000) or 'end' (23:59:59.999)
 */
export const parseLocalDateBoundary = (
    dateStr?: string | number | Date | null,
    boundary: 'start' | 'end' = 'start'
): Date | null => {
    if (!dateStr) return null;

    let year: number;
    let month: number;
    let day: number;

    if (typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dateStr)) {
        const parts = dateStr.substring(0, 10).split('-').map(Number);
        year = parts[0]!;
        month = parts[1]! - 1; // JS 0-indexed month
        day = parts[2]!;
    } else {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return null;
        year = d.getFullYear();
        month = d.getMonth();
        day = d.getDate();
    }

    if (boundary === 'start') {
        return new Date(year, month, day, 0, 0, 0, 0);
    } else {
        return new Date(year, month, day, 23, 59, 59, 999);
    }
};