const mongoose=require('mongoose');

const mjournal2schema = new mongoose.Schema({
    feeAccounting: Boolean,
    feeAccountingLedgerId: String,
    feeAccountingRevision: Number,
    feeAccountingLine: Number,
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
    year: {
type: String
},
accgroup: {
type: String
},
costcenter: {
type: String,
trim: true
},
institution: {type:String,trim:true},
account: {
type: String
},
acctype: {
type: String
},
transaction: {
type: String
},
transactionref: {
type: String
},
subledger: {
type: String
},
cogs: {
type: String
},
activitydate: {
type: Date
},
amount: {
type: Number
},
credit: {
type: Number
},
debit: {
type: Number
},
type: {
type: String
},
student: {
type: String
},
regno: {
type: String
},
empid: {
type: String
},
status1: {
        type: String
    },
    comments: {
        type: String
    }
})
//
mjournal2schema.index({colid:1,costcenter:1,year:1,activitydate:1});
mjournal2schema.index({colid:1,feeAccountingLedgerId:1,feeAccountingRevision:1,feeAccountingLine:1},{unique:true,partialFilterExpression:{feeAccounting:true}});
for(const operation of ['updateOne','updateMany','findOneAndUpdate','replaceOne','findOneAndReplace','deleteOne','deleteMany','findOneAndDelete']) {
    mjournal2schema.pre(operation,async function(){
        if(await this.model.exists({$and:[this.getFilter(),{feeAccounting:true}]}).session(this.getOptions().session||null))throw Error('Automatic fee accounting entries are immutable. Reverse or correct the source fee record instead.');
    });
}
mjournal2schema.pre('save',async function(){
    if(!this.isNew&&this.isModified()&&await this.constructor.exists({_id:this._id,feeAccounting:true}).session(this.$session()||null))throw Error('Automatic fee accounting entries cannot be edited');
});
mjournal2schema.pre('deleteOne',{document:true,query:false},async function(){
    if(await this.constructor.exists({_id:this._id,feeAccounting:true}).session(this.$session()||null))throw Error('Automatic fee accounting entries cannot be deleted');
});
mjournal2schema.pre('bulkWrite',async function(next,operations){
    try{
        for(const op of operations){
            const entry=op.updateOne||op.updateMany||op.replaceOne||op.deleteOne||op.deleteMany;
            if(entry&&await this.exists({$and:[entry.filter||{},{feeAccounting:true}]}))throw Error('Automatic fee accounting entries cannot be edited or deleted');
        }
        next();
    }catch(error){next(error);}
});
const mjournal2=mongoose.model('mjournal2',mjournal2schema);

module.exports=mjournal2;

