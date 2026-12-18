/**
 * A1Topup Operator Configuration
 * Centralized operator code definitions for all recharge types
 * https://business.a1topup.com/developer_api
 */

const OPERATORS = {
    // ===== MOBILE PREPAID =====
    MOBILE_PREPAID: {
        'A': { name: 'Airtel', category: 'prepaid', type: 'mobile' },
        'BR': { name: 'BSNL STV', category: 'prepaid', type: 'mobile' },
        'BT': { name: 'BSNL Topup', category: 'prepaid', type: 'mobile' },
        'I': { name: 'Idea', category: 'prepaid', type: 'mobile' },
        'RC': { name: 'Reliance Jio', category: 'prepaid', type: 'mobile' },
        'V': { name: 'Vodafone', category: 'prepaid', type: 'mobile' }
    },

    // ===== DTH (Direct-to-Home) =====
    DTH: {
        'ATV': { name: 'Airtel DTH', category: 'dth', type: 'dth' },
        'DTV': { name: 'Dish TV', category: 'dth', type: 'dth' },
        'STV': { name: 'Sun Direct', category: 'dth', type: 'dth' },
        'TTV': { name: 'Tata Sky', category: 'dth', type: 'dth' },
        'VTV': { name: 'Videocon', category: 'dth', type: 'dth' }
    },

    // ===== POSTPAID =====
    POSTPAID: {
        'LAT': { name: 'Airtel Landline', category: 'postpaid', type: 'postpaid' },
        'PAT': { name: 'Airtel Postpaid', category: 'postpaid', type: 'postpaid' },
        'LBS': { name: 'BSNL Landline', category: 'postpaid', type: 'postpaid' },
        'BP': { name: 'BSNL Postpaid', category: 'postpaid', type: 'postpaid' },
        'IP': { name: 'Idea Postpaid', category: 'postpaid', type: 'postpaid' },
        'JPP': { name: 'Jio Postpaid', category: 'postpaid', type: 'postpaid' },
        'LMT': { name: 'MTNL Delhi', category: 'postpaid', type: 'postpaid' },
        'DP': { name: 'Tata Docomo Postpaid', category: 'postpaid', type: 'postpaid' },
        'VP': { name: 'Vodafone Postpaid', category: 'postpaid', type: 'postpaid' }
    },

    // ===== ELECTRICITY =====
    ELECTRICITY: {
        'AEML': { name: 'Adani Power', category: 'electricity', type: 'electricity' },
        'AJV': { name: 'Ajmer Vidyut Vitran - Rajasthan', category: 'electricity', type: 'electricity' },
        'APDCLN': { name: 'APDCL Non-RAPDR - Assam', category: 'electricity', type: 'electricity' },
        'APEPDCL': { name: 'APEPDCL - Andhra Pradesh', category: 'electricity', type: 'electricity' },
        'APDCLR': { name: 'Assam Power Distribution - RAPDR', category: 'electricity', type: 'electricity' },
        'BESCOM': { name: 'Bangalore Electricity Supply Company', category: 'electricity', type: 'electricity' },
        'BEST': { name: 'BEST Mumbai', category: 'electricity', type: 'electricity' },
        'BHES': { name: 'Bharatpur Electricity Services', category: 'electricity', type: 'electricity' },
        'BESL': { name: 'Bikaner Electricity Supply', category: 'electricity', type: 'electricity' },
        'BMESTU': { name: 'BrihanMumbai Electric Supply', category: 'electricity', type: 'electricity' },
        'BSES': { name: 'BSES Rajdhani Power - Delhi', category: 'electricity', type: 'electricity' },
        'BSESY': { name: 'BSES Yamuna Power - Delhi', category: 'electricity', type: 'electricity' },
        'APCPDCL': { name: 'Central Power Distribution - Andhra Pradesh', category: 'electricity', type: 'electricity' },
        'CESC': { name: 'CESC - West Bengal', category: 'electricity', type: 'electricity' },
        'CESCOM': { name: 'Chamundeshwari Electricity Supply - Mysore', category: 'electricity', type: 'electricity' },
        'CSPDCL': { name: 'Chhattisgarh State Power Distribution', category: 'electricity', type: 'electricity' },
        'DGVCL': { name: 'Dakshin Gujarat Vij Company', category: 'electricity', type: 'electricity' },
        'DHBVN': { name: 'Dakshin Haryana Bijli Vitran Nigam', category: 'electricity', type: 'electricity' },
        'ARPDOP': { name: 'Department of Power - Arunachal Pradesh', category: 'electricity', type: 'electricity' },
        'NDOP': { name: 'Department of Power - Nagaland', category: 'electricity', type: 'electricity' },
        'DDCL': { name: 'DNH Power Distribution Company', category: 'electricity', type: 'electricity' },
        'GPCL': { name: 'Gift Power Company', category: 'electricity', type: 'electricity' },
        'GOAELC': { name: 'Goa Electricity', category: 'electricity', type: 'electricity' },
        'PGPED': { name: 'Puducherry Electricity Department', category: 'electricity', type: 'electricity' },
        'GESCL': { name: 'Gulbarga Electricity Supply Company', category: 'electricity', type: 'electricity' },
        'HPSEBL': { name: 'Himachal Pradesh State Electricity Board', category: 'electricity', type: 'electricity' },
        'HESCOM': { name: 'Hubli Electricity Supply Company', category: 'electricity', type: 'electricity' },
        'IPWB': { name: 'India Power - West Bengal', category: 'electricity', type: 'electricity' },
        'IPCL': { name: 'India Power Corporation', category: 'electricity', type: 'electricity' },
        'JVV': { name: 'Jaipur Vidyut Vitran Nigam - Rajasthan', category: 'electricity', type: 'electricity' },
        'JKPDD': { name: 'Jammu & Kashmir Power Development Department', category: 'electricity', type: 'electricity' },
        'JUSCL': { name: 'Jamshedpur Utilities and Services Company', category: 'electricity', type: 'electricity' },
        'JBVNL': { name: 'JBVNL - Jharkhand', category: 'electricity', type: 'electricity' },
        'JDVV': { name: 'Jodhpur Vidyut Vitran Nigam - Rajasthan', category: 'electricity', type: 'electricity' },
        'KDHPCPL': { name: 'Kannan Devan Hills Power', category: 'electricity', type: 'electricity' },
        'KESCO': { name: 'Kanpur Electricity Supply Company', category: 'electricity', type: 'electricity' },
        'KEDL': { name: 'KEDL - Kota', category: 'electricity', type: 'electricity' },
        'KSEB': { name: 'Kerala State Electricity Board', category: 'electricity', type: 'electricity' },
        'LED': { name: 'Lakshadweep Electricity Department', category: 'electricity', type: 'electricity' },
        'MGVCL': { name: 'Madhya Gujarat Vij Company', category: 'electricity', type: 'electricity' },
        'MPPKVVCLMR': { name: 'MP Madhya Kshetra Vidyut Vitaran - Rural', category: 'electricity', type: 'electricity' },
        'MPPKVVCL': { name: 'MP Poorv Kshetra Vidyut Vitaran - Urban', category: 'electricity', type: 'electricity' },
        'MVVNL': { name: 'Madhyanchal Vidyut Vitran Nigam', category: 'electricity', type: 'electricity' },
        'MESCOMR': { name: 'Mangalore Electricity Supply - RAPDR', category: 'electricity', type: 'electricity' },
        'MESCOMNR': { name: 'Mangalore Electricity Supply - Non-RAPDR', category: 'electricity', type: 'electricity' },
        'MSPDCLPR': { name: 'Manipur State Power Distribution - Prepaid', category: 'electricity', type: 'electricity' },
        'MEPDCL': { name: 'MEPDCL - Meghalaya', category: 'electricity', type: 'electricity' },
        'MKV': { name: 'MP Madhya Kshetra Vidyut Vitaran - Urban', category: 'electricity', type: 'electricity' },
        'MPPKVVCLPU': { name: 'MP Poorv Kshetra Vidyut Vitaran - Jabalpur / Rural', category: 'electricity', type: 'electricity' },
        'MSEDC': { name: 'MSEDC - Maharashtra', category: 'electricity', type: 'electricity' },
        'MCG': { name: 'Municipal Corporation of Gurugram', category: 'electricity', type: 'electricity' },
        'MVV': { name: 'Muzaffarpur Vidyut Vitran', category: 'electricity', type: 'electricity' },
        'NESCO': { name: 'NESCO Odisha', category: 'electricity', type: 'electricity' },
        'NDMC': { name: 'New Delhi Municipal Council', category: 'electricity', type: 'electricity' },
        'NP': { name: 'Noida Power', category: 'electricity', type: 'electricity' },
        'NBE': { name: 'North Bihar Electricity', category: 'electricity', type: 'electricity' },
        'NDPL': { name: 'North Delhi Power', category: 'electricity', type: 'electricity' },
        'PGVCL': { name: 'Paschim Gujarat Vij Company', category: 'electricity', type: 'electricity' },
        'PKV': { name: 'Paschim Kshetra Vitaran - Madhya Pradesh', category: 'electricity', type: 'electricity' },
        'MPED': { name: 'Power & Electricity Department - Mizoram', category: 'electricity', type: 'electricity' },
        'PSPCL': { name: 'Punjab State Power Corporation', category: 'electricity', type: 'electricity' },
        'RELIANCE': { name: 'Reliance Energy', category: 'electricity', type: 'electricity' },
        'SPR': { name: 'Sikkim Power Rural', category: 'electricity', type: 'electricity' },
        'SPU': { name: 'Sikkim Power Urban', category: 'electricity', type: 'electricity' },
        'SNDL': { name: 'SNDL Power - Nagpur', category: 'electricity', type: 'electricity' },
        'SBE': { name: 'South Bihar Electricity', category: 'electricity', type: 'electricity' },
        'SOUTHCO': { name: 'SOUTHCO Odisha', category: 'electricity', type: 'electricity' },
        'SPA': { name: 'Southern Power - Andhra Pradesh', category: 'electricity', type: 'electricity' },
        'SPT': { name: 'Southern Power - Telangana', category: 'electricity', type: 'electricity' },
        'TPDM': { name: 'Tata Power - Mumbai', category: 'electricity', type: 'electricity' },
        'TPD': { name: 'Tata Power Delhi', category: 'electricity', type: 'electricity' },
        'TNEB': { name: 'TNEB - Tamil Nadu', category: 'electricity', type: 'electricity' },
        'TRP': { name: 'Torrent Power - Agra', category: 'electricity', type: 'electricity' },
        'TORRENTAHM': { name: 'Torrent Power - Ahmedabad', category: 'electricity', type: 'electricity' },
        'TORRENTBHI': { name: 'Torrent Power - Bhiwandi', category: 'electricity', type: 'electricity' },
        'TORRENTDAH': { name: 'Torrent Power - Dahej', category: 'electricity', type: 'electricity' },
        'TORRENTSHI': { name: 'Torrent Power - Shil', category: 'electricity', type: 'electricity' },
        'TORRENTSUR': { name: 'Torrent Power - Surat', category: 'electricity', type: 'electricity' },
        'TPADL': { name: 'TP Ajmer Distribution', category: 'electricity', type: 'electricity' },
        'TPCODL': { name: 'TP Central Odisha Distribution', category: 'electricity', type: 'electricity' },
        'TSECL': { name: 'Tripura State Electricity Corporation', category: 'electricity', type: 'electricity' },
        'TSNPDCL': { name: 'Telangana Northern Power', category: 'electricity', type: 'electricity' },
        'UPPCLU': { name: 'UPPCL Urban - Uttar Pradesh', category: 'electricity', type: 'electricity' },
        'UPPCLR': { name: 'UPPCL Rural - Uttar Pradesh', category: 'electricity', type: 'electricity' },
        'UKPCL': { name: 'Uttarakhand Power Corporation', category: 'electricity', type: 'electricity' },
        'UGVCL': { name: 'Uttar Gujarat Vij Company', category: 'electricity', type: 'electricity' },
        'UHBV': { name: 'Uttar Haryana Bijli Vitran Nigam', category: 'electricity', type: 'electricity' },
        'WBSEDCL': { name: 'WBSEDCL - West Bengal', category: 'electricity', type: 'electricity' },
        'WESCO': { name: 'Western Electricity Supply - Odisha', category: 'electricity', type: 'electricity' }
    },

    // ===== GAS =====
    GAS: {
        'AG': { name: 'Adani Gas', category: 'gas', type: 'gas' },
        'GG': { name: 'Gujarat Gas', category: 'gas', type: 'gas' },
        'HPCLGC': { name: 'HP Gas', category: 'gas', type: 'gas' },
        'IG': { name: 'Indraprastha Gas', category: 'gas', type: 'gas' },
        'MG': { name: 'Mahanagar Gas', category: 'gas', type: 'gas' }
    },

    // ===== FASTAG =====
    FASTAG: {
        'APB': { name: 'Andhra Pradesh Bank FASTag', category: 'fastag', type: 'fastag' },
        'AXF': { name: 'Axis FASTag', category: 'fastag', type: 'fastag' },
        'BBF': { name: 'Bob FASTag', category: 'fastag', type: 'fastag' },
        'EFF': { name: 'EXIM Bank FASTag', category: 'fastag', type: 'fastag' },
        'FDF': { name: 'Federal Bank FASTag', category: 'fastag', type: 'fastag' },
        'HDF': { name: 'HDFC FASTag', category: 'fastag', type: 'fastag' },
        'ICF': { name: 'ICICI FASTag', category: 'fastag', type: 'fastag' },
        'IBF': { name: 'IDFCB FASTag', category: 'fastag', type: 'fastag' },
        'IFF': { name: 'IFSC FASTag', category: 'fastag', type: 'fastag' },
        'IHMCF': { name: 'IHBK FASTag', category: 'fastag', type: 'fastag' },
        'INDF': { name: 'IndusInd FASTag', category: 'fastag', type: 'fastag' },
        'JKF': { name: 'J&K Bank FASTag', category: 'fastag', type: 'fastag' },
        'KMF': { name: 'Kotak FASTag', category: 'fastag', type: 'fastag' },
        'PMF': { name: 'Punjab National Bank FASTag', category: 'fastag', type: 'fastag' },
        'PTF': { name: 'Punjab Sindh FASTag', category: 'fastag', type: 'fastag' },
        'SBF': { name: 'SBI FASTag', category: 'fastag', type: 'fastag' }
    },

    // ===== GIFT CARD =====
    GIFT_CARD: {
        'GLF': { name: 'Google Play', category: 'giftcard', type: 'giftcard' }
    }
};

/**
 * Get operator info by code
 * @param {string} operatorCode - The operator code (e.g., 'RC', 'A', 'DTV')
 * @returns {object|null} Operator info or null if not found
 */
const getOperatorByCode = (operatorCode) => {
    if (!operatorCode) return null;
    
    for (const category in OPERATORS) {
        if (OPERATORS[category][operatorCode]) {
            return {
                code: operatorCode,
                ...OPERATORS[category][operatorCode]
            };
        }
    }
    return null;
};

/**
 * Get all operators in a category
 * @param {string} category - The category (prepaid, dth, postpaid, electricity, gas, fastag, giftcard)
 * @returns {object} Operators in that category
 */
const getOperatorsByCategory = (category) => {
    return OPERATORS[category.toUpperCase()] || {};
};

/**
 * Validate operator code for a given category
 * @param {string} operatorCode - The operator code
 * @param {string} categoryType - The category type (prepaid, dth, etc.)
 * @returns {boolean}
 */
const isValidOperator = (operatorCode, categoryType) => {
    const operator = getOperatorByCode(operatorCode);
    if (!operator) return false;
    return operator.category === categoryType || operator.type === categoryType;
};

/**
 * Get minimum and maximum recharge amount for an operator
 * @param {string} operatorCode - The operator code
 * @returns {object} { min, max }
 */
const getRechargeAmountRange = (operatorCode) => {
    const operator = getOperatorByCode(operatorCode);
    
    // Default ranges - adjust per your requirements
    const ranges = {
        'prepaid': { min: 10, max: 10000 },
        'dth': { min: 50, max: 5000 },
        'postpaid': { min: 100, max: 50000 },
        'electricity': { min: 100, max: 100000 },
        'gas': { min: 100, max: 10000 },
        'fastag': { min: 100, max: 100000 },
        'giftcard': { min: 100, max: 500000 }
    };
    
    return ranges[operator?.category] || { min: 10, max: 10000 };
};

module.exports = {
    OPERATORS,
    getOperatorByCode,
    getOperatorsByCategory,
    isValidOperator,
    getRechargeAmountRange
};
