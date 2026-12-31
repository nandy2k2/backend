const mongoose=require('mongoose');

const hrsalstructureschema = new mongoose.Schema({
    name: {
        type: String,
        required: [true,'Please enter name']
    },
    user: {
        type: String,
        required: [true,'Please enter user'],
        unique: false
    },
    colid: {
        type: Number,
        required: [true,'Please enter colid']
    },
    structure: {
type: String
},
structureid: {
type: String
},
employee: {
type: String
},
empid: {
type: String
},
component: {
type: String
},
amount: {
type: Number
},
type: {
type: String
},
level: {
type: String
},
effectivedate: {
type: Date
},
applieddate: {
type: Date
},
status1: {
        type: String
    },
    comments: {
        type: String
    }
})
//
hrsalstructureschema.add({appraisalIncrementId:String,appraisalSourceId:String,appraisalReplacedBy:String});
hrsalstructureschema.add({ paygroup: String, percent: Number, assignmentid: String });
// Employer contributions of Payroll dashboard 2, the same list on every row of one assignment. They are part of CTC and never paid in hand.
hrsalstructureschema.add({ employer: { type: [mongoose.Schema.Types.Mixed], default: undefined } });
const hrsalstructure=mongoose.model('hrsalstructure',hrsalstructureschema);

module.exports=hrsalstructure;
