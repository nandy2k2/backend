const mongoose=require('mongoose');

const userschema = new mongoose.Schema({
    uilanguage:{type:String,enum:['en','hi','kn','bn','gu']},
    scholarshipapplicationrevision: Number,
    email: {
        type: String,
        required: [true,'Please enter email'],
        unique: true
    },
    googleemail: {
        type: String
    },
    biometricid: {
        type: String,
        trim: true
    },
    excluded: {
        type: String,
        enum: ['Yes', 'No'],
        default: 'No'
    },
    authenticator: {
        type: String,
        enum: ['Yes', 'No'],
        default: function () {
            return String(this.role || '').toLowerCase() === 'student' ? 'No' : 'Yes';
        }
    },
    authenticatordate: {
        type: Date
    },
    authenticatorsecret: {
        type: String
    },
    authenticatorsetupdate: {
        type: Date
    },
    name: {
        type: String,
        required: [true,'Please enter name']
    },
    phone: {
        type: String,
        required: [true,'Please enter phone']
    },
    password: {
        type: String,
        required: [true,'Please enter password']
    },
    role: {
        type: String,
        required: [true,'Please enter role']
    },
    regno: {
        type: String,
        required: [true,'Please enter regno']
    },
    scholarnumber: {
        type: String
    },
    abcid: {
        type: String
    },
    program: {
        type: String
    },
    programcode: {
        type: String,
        required: [true,'Please enter program code']
    },
    admissionyear: {
        type: String,
        required: [true,'Please enter admission year']
    },
    academicyear: {
        type: String
    },
    isfinalyear: {
        type: String,
        enum: ['Yes', 'No'],
        default: 'No'
    },
    rollno: {
        type: String
    },
    semester: {
        type: String,
        required: [true,'Please enter semester']
    },
    section: {
        type: String,
        required: [true,'Please enter section']
    },
    gender: {
        type: String
    },
    state: {
        type: String
    },
    country: { type: String },
    city: {
        type: String
    },
    district: {
        type: String
    },
    pincode: {
        type: String
    },
    department: {
        type: String,
        required: [true,'Please enter role']
    },
    designation: {
        type: String
    },
    pan: {
        type: String
    },
    photo: {
        type: String
    },
    guardianname: {
        type: String
    },
    guardianmobile: {
        type: String
    },
    guardianemail: {
        type: String
    },
    expotoken: {
        type: String
    },
    expopushtoken: {
        type: String
    },
    notification: {
        type: String,
        enum: ['Yes', 'No'],
        default: 'Yes'
    },
    category: {
        type: String
    },
    nationality: {
        type: String
    },
    address: {
        type: String
    },
    permanentaddress: { type: String },
    presentaddress: { type: String },
    contact: { type: String },
    aadhar: { type: String },
    feecategory: { type: String },
    quota: {
        type: String
    },
    feecategorytransferrevision: {type:Number,default:0},
    annualincome: {
        type: String
    },
    freeshipcardholder: {
        type: String,
        enum: ['Yes', 'No'],
        default: 'No'
    },
    user: {
        type: String
    },
    addedby: {
        type: String
    },
    status1: {
        type: String
    },
    comments: {
        type: String
    },
    lastlogin: {
        type: Date
    },
    colid: {
        type: Number,
        required: [true,'Please enter colid']
    },
    // Filled when Change institution transfers the user here: the colid the user came from, and 'Transfer'. Blank for everybody else.
    oldcolid: { type: Number },
    accesstype: { type: String, trim: true },
    status: {
        type: Number,
        required: [true,'Please enter status']
    },
    fathername: {
        type: String
    },
    mothername: {
        type: String
    },
    fathermobile: { type: String },
    mothermobile: { type: String },
    dob: {
        type: String
    },
    birthdate: {
        type: Date
    },
    joiningdate: {
        type: Date
    },
    // Onboarding > Student GR: general register number, unique in the institution (checked when saving), and its add date.
    grno: { type: String, trim: true },
    gradddate: { type: Date },
    eligibilityname: {
        type: String
    },
    srno: {
        type: Number
    },
    degree: {
        type: String
    },
    regulation: {
        type: String
    },
    samestate: {
        type: String
    },
    admissionapplicationid: {
        type: String
    },
    Major: {
        type: String
    },
    Minor: {
        type: String
    },
    AEC: {
        type: String
    },
    SEC: {
        type: String
    },
    VAC: {
        type: String
    },
    IDC: {
        type: String
    },
    MDC: {
        type: String
    },
    minorsub: {
        type: String
    },
    vocationalsub: {
        type: String
    },
    mdcsub: {
        type: String
    },
    othersub:{
        type: String
    }, // other subjects means PW/AP/CE Subjects
    merit: {
        type: String
    },
    obtain: {
        type:Number
    },
    bonus: {
        type: Number
    },
    weightage: {
        type: Number
    },
    ncctype: {
        type: String
    },
    isdisabled: {
        type: String
    },
    scholarship:{
        type: String
    },
    skills: {
        type: String
    },
    institution:{
        type: String
    },
    Mediumofinstruction:{
        type: String
    },
    specialization1:{
        type: String
    },
    specialization2:{
        type: String
    },
    profileapprovalstatus:{
        type: String
    },
    profileapprovalcomments:{
        type: String
    },
    enrollmentprofilerevision: { type: Number, default: 0 },
    // Files that came with the person, for example from the Recruitment dashboard. url needs a login.
    documents: { type: [new mongoose.Schema({ name: String, filename: String, mimetype: String, size: Number, url: String, fileid: String, source: String, addedat: Date }, { _id: false })], default: undefined },
    customFields: {
        type: Map,
        of: mongoose.Schema.Types.Mixed,
        default: {}
    }
})
//
const User=mongoose.models.Users || mongoose.model('Users',userschema);

module.exports=User;
