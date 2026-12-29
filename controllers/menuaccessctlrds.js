const menuaccessds = require('./../Models/menuaccessds');
const User = require('./../Models/user');
const optionalOrder = value => {
  if (value === undefined || value === null || String(value).trim() === '') return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error('Order must be a valid number');
  return parsed;
};
const syncGroupOrder = async (row,value) => {
  if(value===undefined)return;
  const order=optionalOrder(value),heading=row.groupname||row.menugroup;
  await menuaccessds.updateMany({colid:row.colid,role:row.role,$or:[{groupname:heading},{groupname:{$in:['',null]},menugroup:heading}]},order===undefined?{$unset:{grouporder:1}}:{$set:{grouporder:order}});
};

exports.getMenuAccessRules = async (req, res) => {
  try {
    const { colid } = req.query;
    const filter = {};

    if (colid) {
      filter.colid = Number(colid);
    }

    let access;
    if(req.query.effective==='1'){
      access=await require('../services/additionalAccess').grantsForRequest(req);
      if(!access||access.colid!==Number(colid))return res.status(401).json({message:'Sign in to load effective access'});
      if(/^sysadmin$/i.test(String(access.actor.role||'').trim()))return res.json({status:'Success',data:[],fullCatalog:true});
      const escape=value=>String(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
      filter.role=new RegExp('^'+escape(access.actor.role)+'$','i');
    }
    let data = await menuaccessds.find(filter).select('colid role menugroup groupname title path access order grouporder displaytitle groupdisplaytitle configured2').sort({ menugroup: 1, title: 1, role: 1 }).lean();
    if(access){
      const pages=access.rows.flatMap(row=>row.pages.map(page=>({colid:access.colid,role:access.actor.role,menugroup:row.group,title:page.title,path:page.path,access:'Allow'})));
      const paths=new Set(pages.map(page=>page.path));
      data=data.filter(row=>!(paths.has(row.path)&&[String(access.actor.role).toLowerCase(),'all'].includes(String(row.role).toLowerCase())));
      data.push(...pages);
      const exclusion=await require('../Models/userPageExclusion').findOne({colid:access.colid,userid:access.actor._id,role:access.actor.role}).lean();
      if(exclusion?.denied?.length){
        const denied=new Set(exclusion.denied);
        data=data.map(row=>denied.has(row.path)?{...row,access:'Deny',userDenied:true}:row);
        for(const path of denied)if(!data.some(row=>row.path===path))data.push({colid:access.colid,role:access.actor.role,path,access:'Deny',userDenied:true});
      }
    }
    // The arranged menu order of the role. The menu must still open when it cannot be read.
    const order=access?await require('../services/roleMenuOrder').forMenu(access.colid,access.actor.role).catch(()=>undefined):undefined;
    res.json({ status: 'Success', data, ...(order?{order}:{}) });
  } catch (err) {
    res.status(500).json({ status: 'Failed', message: err.message });
  }
};

exports.createMenuAccessRule = async (req, res) => {
  try {
    const { colid, menugroup, groupname, title, path, role, access, user } = req.body;

    if (!colid || !menugroup || !title || !path || !role || !access) {
      return res.status(400).json({ status: 'Failed', message: 'All fields are required' });
    }

    const data = await menuaccessds.create({
      colid: Number(colid),
      menugroup,
      groupname: groupname || menugroup,
      title,
      path,
      role,
      access,
      order: optionalOrder(req.body.order),
      grouporder: optionalOrder(req.body.grouporder),
      user,
      status1: 'Submitted',
      comments: 'NA'
    });

    await syncGroupOrder(data,req.body.grouporder);
    res.status(201).json({ status: 'Success', data });
  } catch (err) {
    res.status(500).json({ status: 'Failed', message: err.message });
  }
};

exports.updateMenuAccessRule = async (req, res) => {
  try {
    const { id } = req.body;
    const { colid, menugroup, groupname, title, path, role, access, user } = req.body;

    const order = optionalOrder(req.body.order);
    const orderUpdate = req.body.order === undefined ? {} : order === undefined ? { $unset: { order: 1 } } : { order };
    const grouporder=optionalOrder(req.body.grouporder);
    const unset={...(orderUpdate.$unset||{}),...(req.body.grouporder!==undefined&&grouporder===undefined?{grouporder:1}:{})};
    const data = await menuaccessds.findByIdAndUpdate(
      id,
      {
        ...(order===undefined?{}:orderUpdate),
        ...(Object.keys(unset).length?{$unset:unset}:{}),
        ...(req.body.grouporder!==undefined&&grouporder!==undefined?{grouporder}:{}),
        colid: Number(colid),
        menugroup,
        groupname: groupname || menugroup,
        title,
        path,
        role,
        access,
        user,
        status1: 'Submitted',
        comments: 'NA'
      },
      { new: true, runValidators: true }
    );

    if (!data) {
      return res.status(404).json({ status: 'Failed', message: 'Rule not found' });
    }
    await syncGroupOrder(data,req.body.grouporder);
    res.json({ status: 'Success', data });
  } catch (err) {
    res.status(500).json({ status: 'Failed', message: err.message });
  }
};

exports.deleteMenuAccessRule = async (req, res) => {
  try {
    const ids = Array.isArray(req.body.ids) ? req.body.ids.filter(Boolean) : [];
    const { id } = req.body;

    if (ids.length) {
      const data = await menuaccessds.deleteMany({ _id: { $in: ids } });
      return res.json({ status: 'Success', deletedCount: data.deletedCount });
    }

    const data = await menuaccessds.findByIdAndDelete(id);

    if (!data) {
      return res.status(404).json({ status: 'Failed', message: 'Rule not found' });
    }

    res.json({ status: 'Success' });
  } catch (err) {
    res.status(500).json({ status: 'Failed', message: err.message });
  }
};

exports.getMenuAccessRoleOptions = async (req, res) => {
  try {
    const { colid } = req.query;
    const filter = {};

    if (colid) {
      filter.colid = Number(colid);
    }

    const roles = await User.distinct('role', filter);
    res.json({ status: 'Success', data: [...new Set([...roles.filter(Boolean),'Sysadmin'])].sort() });
  } catch (err) {
    res.status(500).json({ status: 'Failed', message: err.message });
  }
};
