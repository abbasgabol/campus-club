import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

// Fictional, portable demo data. This script never connects to a database.
const schools = [
  ['Mehr Coast University', 'mehrcoast.edu.pk'],
  ['Crescent Valley Institute', 'crescentvalley.edu.pk'],
  ['Indus Design University', 'indusdesign.edu.pk'],
  ['Northbridge College', 'northbridge.edu'],
  ['Atlas School of Technology', 'atlastech.edu'],
];
const students = [
  ['Areeba Malik','designer','Karachi','Mapping accessible entrances','Figma,accessibility,UX'],
  ['Rayyan Shah','developer','Lahore','Building a bus arrival dashboard','React,TypeScript,maps'],
  ['Hina Qureshi','marketer','Islamabad','Interviewing student founders','research,content,branding'],
  ['Daniyal Farooq','founder','Karachi','Testing a refill station idea','startups,operations,research'],
  ['Meher Iqbal','exploring','Lahore','Learning how sound design works','audio,illustration,writing'],
  ['Zain Abbas','developer','Islamabad','Making timetable conflicts visible','Python,SQL,education'],
  ['Mahnoor Tariq','designer','Karachi','Sketching a clearer clinic queue','service design,Figma,research'],
  ['Saad Nadeem','marketer','Lahore','Planning a campus radio launch','audio,copywriting,community'],
  ['Laiba Hassan','developer','Islamabad','Prototyping a library seat tracker','Vue,databases,IoT'],
  ['Uzair Ahmed','founder','Karachi','Interviewing food stall owners','operations,finance,interviews'],
  ['Anaya Rauf','designer','Lahore','Testing Urdu typography on phones','typography,UX,illustration'],
  ['Bilal Khan','exploring','Islamabad','Trying a first data visualization','Python,statistics,writing'],
  ['Zoya Aslam','developer','Karachi','Building an offline notes app','React,storage,TypeScript'],
  ['Ibrahim Siddiq','marketer','Lahore','Measuring workshop attendance','analytics,events,copywriting'],
  ['Rida Saeed','founder','Islamabad','Exploring a used textbook exchange','startups,finance,community'],
  ['Arham Javed','designer','Karachi','Redesigning a crowded timetable','Figma,UX,accessibility'],
  ['Nimra Yousuf','developer','Lahore','Building a volunteer signup tool','Node.js,SQL,community'],
  ['Farah Latif','marketer','Islamabad','Writing interviews for a campus zine','writing,editing,branding'],
  ['Hassan Mir','exploring','Karachi','Learning to draw interface icons','illustration,icons,Figma'],
  ['Emaan Akhtar','designer','Lahore','Prototyping a multilingual glossary','typography,research,UX'],
  ['Taha Riaz','developer','Islamabad','Plotting air quality readings','Python,data,visualization'],
  ['Amna Nisar','founder','Karachi','Planning a peer tutoring pilot','education,operations,finance'],
  ['Kashif Ali','marketer','Lahore','Testing a newsletter signup flow','analytics,content,UX'],
  ['Saira Kamal','exploring','Islamabad','Exploring motion in web interfaces','CSS,animation,design'],
];
const now = Date.now();
const date = (days: number) => new Date(now + days * 86400000).toISOString();
const id = (group: string, n: number) => `${group}-0000-4000-8000-${String(n).padStart(12,'0')}`;
const people = students.map(([name,role,city,headline,skills],i) => {
  const school = schools[i % schools.length];
  const username = name.toLowerCase().replace(/ /g,'_');
  return {id:id('10000000',i+1),name,role,city,headline,username,
    email:`${i===0?'demo':i===1?'demo2':username}@${school[1]}`,university:school[0],skills:skills.split(','),
    interests:[skills.split(',')[1], i%2?'Open source':'Entrepreneurship'],
    availability:2+(i*3)%12,avatarKey:`Memoji-${String(i+1).padStart(2,'0')}.png`,
    bio:i>20?'':`I’m working on ${headline.toLowerCase()}. Happy to trade ideas about ${skills.split(',')[0]}.`,
    visibility:['members','connections','private','public'][i%4],
    legalAcceptance:['terms','privacy','community'].map(document=>({document,version:'demo',acceptedAt:date(-40+i)})),
    links:{website:`https://example.org/${username}`},createdAt:date(-40+i)};
});
const prompts = [
  'The ramp entrances on our first map are still missing two buildings. Can anyone help check them?',
  'I got the bus dashboard to refresh without jumping back to the top of the page.',
  'Three founders mentioned the same onboarding problem in interviews this week.',
  'Our refill station estimate changes a lot if we include weekend foot traffic.',
  'I tried recording the courtyard at different times and the evening sounds surprised me.',
  'The timetable conflict view now highlights overlapping labs in the same room.',
  'The clinic queue sketch needs a clearer way to explain estimated waiting time.',
  'We have a draft playlist for the campus radio pilot. What should the opening segment cover?',
  'The seat tracker prototype is ready for a test on the second floor of the library.',
  'A stall owner suggested measuring packaging waste by shift instead of by day.',
  'The Urdu font comparison is easier to read at 16 pixels on my old phone.',
  'I made my first chart from public transport data and learned to label the units.',
  'Offline notes now survive a browser restart in our prototype.',
  'The workshop signup sheet showed a big difference between registrations and attendance.',
  'Would a textbook exchange work better with campus pickup points?',
  'I moved the timetable filters closer to the results after a usability session.',
  'The volunteer form now shows the next available shift before submitting.',
  'Our zine interview with the ceramics society is ready for edits.',
  'I drew twelve icons for a practice dashboard and four still look too similar.',
  'The glossary prototype lets readers switch languages without losing their place.',
  'I plotted a week of air quality readings and marked the missing samples.',
  'The tutoring pilot needs a way to match students by available evenings.',
  'The newsletter signup test got better results when the preview appeared first.',
  'I’m trying a reduced motion version of the navigation animation.',
];
const posts = Array.from({length:60},(_,i) => {
  const author=people[i%24], round=Math.floor(i/24);
  const endings=['',' I can share the prototype at the next study session.',' I’d appreciate feedback from anyone working on a related idea.'];
  return {id:id('20000000',i+1),authorId:author.id,kind:['update','achievement','project','poll'][i%4],
    body:prompts[i%24]+endings[round]+(i===59?' '+prompts.join(' '):''),createdAt:date(-i/5),
    image:i<10?`data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 140"><rect width="240" height="140" fill="#e2eaff"/><circle cx="${45+i*12}" cy="55" r="32" fill="#1453cf"/><path d="M0 140 L120 40 L240 140Z" fill="#91afff"/></svg>`)}`:null,
    imageAlt:i<10?'Abstract blue circle and triangle study':null,
    linkUrl:i%5===0?`https://example.org/projects/${i+1}`:null,
    pollOptions:i%4===3?['Try the prototype','Review the notes']:null};
});
const follows=people.flatMap((p,i)=>[1,3,7].map(offset=>({followerId:p.id,followedId:people[(i+offset)%24].id})));
const requests=Array.from({length:12},(_,i)=>({
  id:id('40000000',i+1),ownerId:people[i].id,kind:['project','hackathon','cofounder'][i%3],
  title:people[i].headline,idea:prompts[i],skillsNeeded:people[i].skills,
  openSpots:1+i%3,hoursPerWeek:4+i%5,deadline:date(i<9?7+i:-i),
  status:i<6?'open':i<8?'filled':i<10?'closed':'expired',
}));
const conversations=Array.from({length:8},(_,i)=>({
  id:id('50000000',i+1),kind:i<6?'direct':'team',
  memberIds:[people[0].id,people[i+1].id],
  messages:Array.from({length:i===0?65:5},(_,j)=>({
    senderId:people[j%2?i+1:0].id,createdAt:date(-2+j/100),
    body:[`Can we review the notes for ${people[i+1].headline.toLowerCase()}?`,
      'Yes, I marked the questions that came up during testing.',
      'I have time after the afternoon lab.',
      'Great, I will bring the latest sketches.'][j%4],read:j<3,
  })),
}));
const data={generatedAt:date(0),schools,people,posts,follows,requests,conversations,
  demoAccounts:{primary:people[0].email,secondary:people[1].email},
  organizers:[{userId:people[2].id,status:'approved'},{userId:people[3].id,status:'pending'}],
  admin:people[4].id,
  blocks:[{from:people[0].id,to:people[23].id}],
  reposts:posts.slice(0,12).map((p,i)=>({postId:p.id,userId:people[(i+4)%24].id,createdAt:date(-i/6)})),
  pollVotes:posts.filter(p=>p.kind==='poll').flatMap(p=>people.slice(0,6).map((person,i)=>({postId:p.id,userId:person.id,option:p.pollOptions![i%2]}))),
  collaboratorInvitations:[{projectOwnerId:people[0].id,recipientId:people[1].id,status:'pending'}],
  pitches:requests.flatMap((r,i)=>[1,2].map(n=>({requestId:r.id,applicantId:people[(i+n)%24].id,
    pitch:prompts[(i+n)%24],status:['pending','shortlisted','accepted','declined'][(i+n)%4]}))),
  teams:requests.slice(0,3).map((r,i)=>({id:id('60000000',i+1),requestId:r.id,
    memberIds:[r.ownerId,people[i+1].id],tasks:[{title:'Review the first prototype',done:true},{title:'Schedule a student test',done:false}]})),
  spaces:[{name:'Design practice',memberIds:people.slice(0,8).map(p=>p.id),
    posts:[{authorId:people[0].id,body:'Here is the checklist for our next accessibility review.',pinned:true,resourceUrl:'https://example.org/checklist'}]}],
  events:Array.from({length:10},(_,i)=>({title:`${people[i].headline} workshop`,startsAt:date(i<8?i+1:-i),saves:3+i,views:30+i*7})),
  mentorship:Array.from({length:6},(_,i)=>({mentorId:people[i+2].id,startsAt:date(i<4?i+2:-i),topic:people[i+2].headline,status:['open','requested','accepted','past'][i%4]})),
  connections:[{from:people[1].id,to:people[0].id,status:'accepted',note:'I enjoyed your map walkthrough.'},
    {from:people[2].id,to:people[0].id,status:'pending',note:'Could we compare interview notes?'},
    {from:people[0].id,to:people[3].id,status:'pending',note:'Your pilot sounds interesting.'}],
  experiences:people.flatMap((p,i)=>Array.from({length:1+i%3},(_,j)=>({userId:p.id,kind:'education',title:j?'Workshop participant':'Undergraduate study',organization:p.university,startedOn:date(-365*(j+1))}))),
  likes:posts.flatMap((p,i)=>[1,2,4].map(n=>({postId:p.id,userId:people[(i+n)%24].id}))),
  comments:posts.slice(0,24).flatMap((p,i)=>[
    {id:id('30000000',i*2+1),postId:p.id,authorId:people[(i+1)%24].id,body:`How did the test for ${people[i].headline.toLowerCase()} go?`,parentId:null},
    {id:id('30000000',i*2+2),postId:p.id,authorId:people[i].id,body:'I have the observations ready for our next session.',parentId:id('30000000',i*2+1)},
  ]),
  notifications:[
    {recipientId:people[0].id,actorId:people[1].id,kind:'connection',entityId:people[1].id,read:true},
    {recipientId:people[0].id,actorId:people[2].id,kind:'like',entityId:posts[0].id,read:false},
    {recipientId:people[0].id,actorId:people[3].id,kind:'comment',entityId:posts[0].id,read:false},
    {recipientId:people[0].id,actorId:people[1].id,kind:'message',entityId:conversations[0].id,read:false},
    {recipientId:people[0].id,actorId:people[2].id,kind:'pitch',entityId:requests[0].id,read:true},
    {recipientId:people[0].id,actorId:people[1].id,kind:'acceptance',entityId:requests[1].id,read:true},
    {recipientId:people[0].id,actorId:people[2].id,kind:'event',entityId:null,read:true},
  ],
  reports:[{reporterId:people[1].id,postId:posts[5].id,reason:'Duplicate workshop announcement for demo review.',status:'open'}],
  saved:posts.slice(0,8).map(p=>({userId:people[0].id,postId:p.id})),
  projects:people.flatMap((p,i)=>Array.from({length:2+i%2},(_,j)=>({ownerId:p.id,title:`${p.headline} · ${j?'field notes':'prototype'}`,visibility:['members','public','private'][j],description:prompts[i]}))),
};
export { data as demoData };
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const output=process.argv[2];
  if(!output) throw new Error('Provide an output JSON path.');
  await writeFile(output,JSON.stringify(data,null,2)+'\n','utf8');
}
