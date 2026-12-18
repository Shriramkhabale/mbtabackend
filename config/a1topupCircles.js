const CIRCLES = [
    { code: '0', name: 'Unknown / Pan India' },
    { code: '13', name: 'Andhra Pradesh', planCircleCode: '49' },
    { code: '24', name: 'Assam', planCircleCode: '56' },
    { code: '17', name: 'Bihar', planCircleCode: '52' },
    { code: '27', name: 'Chhattisgarh', planCircleCode: '101' },
    { code: '5', name: 'Delhi', planCircleCode: '10' },
    { code: '12', name: 'Gujarat', planCircleCode: '98' },
    { code: '20', name: 'Haryana', planCircleCode: '96' },
    { code: '21', name: 'Himachal Pradesh', planCircleCode: '03' },
    { code: '25', name: 'Jammu and Kashmir', planCircleCode: '55' },
    { code: '22', name: 'Jharkhand', planCircleCode: '105' },
    { code: '9', name: 'Karnataka', planCircleCode: '06' },
    { code: '14', name: 'Kerala', planCircleCode: '95' },
    { code: '16', name: 'Madhya Pradesh', planCircleCode: '93' },
    { code: '4', name: 'Maharashtra', planCircleCode: '90' },
    { code: '23', name: 'Orissa', planCircleCode: '53' },
    { code: '1', name: 'Punjab', planCircleCode: '02' },
    { code: '18', name: 'Rajasthan', planCircleCode: '70' },
    { code: '8', name: 'Tamil Nadu', planCircleCode: '94' },
    { code: '10', name: 'Uttar Pradesh East', planCircleCode: '54' },
    { code: '11', name: 'Uttar Pradesh West', planCircleCode: '97' },
    { code: '2', name: 'West Bengal', planCircleCode: '51' },
    { code: '3', name: 'Mumbai', planCircleCode: '92' },
    { code: '7', name: 'Chennai', planCircleCode: '40' },
    { code: '26', name: 'North East', planCircleCode: '16' },
    { code: '6', name: 'Kolkata', planCircleCode: '31' }
];

const getCircleByRechargeCode = (code) =>
    CIRCLES.find((circle) => circle.code === String(code));

module.exports = { CIRCLES, getCircleByRechargeCode };
