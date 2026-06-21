const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors:{origin:'*'}, pingTimeout:60000, pingInterval:25000 });

app.use(express.static(path.join(__dirname,'../public')));

const LOBBY_MAX = 8;
const KICK_BAN_MS = 10*60*1000;

const WORD_LIST = [
  'AppleSauce','BagelBoy','CinnamonRoll','DonutDude','EggRoll','FrenchFry','GummiBear','HotDog',
  'IceCream','JellyBean','KiwiSlice','LemonDrop','MapleSyrup','NoodleSoup','OrangePeel','PizzaSlice',
  'QuailEgg','RamenBowl','SushiRoll','TacoBell','UdonNoodle','VanillaPuff','WaffleStack','XtraCheese',
  'YogurtCup','ZestyLime','AlmondMilk','BubbleTea','CaramelPop','DumplingKing','EspressoShot','FudgeCake',
  'GarlicBread','HoneyBee','IrishStew','JamToast','KetchupBot','LollipopKid','MuffinTop','NachoCheese',
  'OnionRing','PretzelTwist','QuickOats','RootBeerFloat','SnickDoodle','ToasterWaffle','UmeboshiPit',
  'VelvetCake','WhippedCream','XtraSpicy','YumYumSauce','ZestyChip','AcaiBowl','BananaChip','CerealKiller',
  'DairyFree','EdamameBean','FigJam','GranolaPal','HazelnutMilk','IndigoMochi','JalapenoPop','KumquatSlice',
  'LimeSorbet','MangoLassi','NutmegRoll','OatmealRaise','PeachPie','QuinceJelly','RaspberryChill',
  'SesameSnap','TangerineZest','UltraFudge','VioletMacaroon','WatermelonBit','YuzuPudding','ZucchiniLoaf',
  'ArcticFox','BumbleBee','ChubbyPanda','DrowsySloth','EagerEagle','FlufffyCat','GrumpyGoose',
  'HappyHedgehog','IcyPenguin','JollyDolphin','KookyKoala','LazeLizard','MelloMoose','NappingNarwhal',
  'OddOtter','PeacefulPanda','QuietQuail','RoundRaccoon','SleepySeal','TinyTurtle','UglyDuckling',
  'VelvetVole','WobbleWalrus','XtraFluffy','YawnYak','ZippyZebra','AbsentBear','BouncyCub','CloudyOwl',
  'DazedDeer','EarlyBird','FuzzyFerret','GloomyGull','HeftyHippo','ImpishIbis','JovialJay','KindKangaroo',
  'LurkingLynx','MajorMagpie','NiftyNewt','OrneryOx','PlumpPigeon','QuirkyQuokka','RusticRaven',
  'SoftSquirrel','TinyToad','UniqueUnicorn','VelvetVixen','WackyWeasel','YippeeYak','ZanyZorilla',
  'AquaChair','BluePillow','CoralCushion','DimpleSofa','EmeraldRug','FluffyCouch','GoldenLamp',
  'HeavyTable','IndigoVase','JadePlant','KhakiCarpet','LimeDoor','MarbleSink','NeonSign','OliveDesk',
  'PinkClock','QuartzShelf','RusticWall','SilverFrame','TealDrape','UltraDesk','VelvetChair',
  'WickerBasket','XtraSoft','YellowBlind','ZenGarden','AtomicToaster','BulkyBlanket','CrispyBlinds',
  'DustyBookcase','ElegantFan','FancyMirror','GlossyFloor','HollowVase','IvoryCandle','JumboCouch',
  'KlutzyLamp','LoftyShelf','MattePot','NavyRug','OpenDoor','PlaidCushion','QuietCorner','RetroTv',
  'SpotlessGlass','TidyRoom','UrbanLoft','VibrantPaint','WornSofa','XLPillow','YawnDesk','ZeroGravity',
  'StargazerX','NebulaPilot','CosmicDrifter','OrbitRider','GalaxyBounce','PlasmaPuff','NovaSurfer',
  'QuasarKid','PulsarPal','VoidWalker','DarkMatterM','LightspeedL','AstroSnack','MoonRocker','SunDrifter',
  'CometChaser','MeteorMunch','StellarSurge','NeutronNap','WarpZoneW','BlackHoleB','CrystalComet',
  'RocketRamen','SpaceNoodle','ZeroGRamen','OrbitalOats','TwilightTaco','EventHorizon','SingularSnack'
];

const lobbies = {};
const kickBans = {}; // socketId -> { lobbyCode -> expiry }

function generateCode(){
  const c='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({length:5},()=>c[Math.floor(Math.random()*c.length)]).join('');
}

function createLobby(){
  const code=generateCode();
  lobbies[code]={code,players:{},seats:new Array(8).fill(null),votes:{},createdAt:Date.now()};
  return lobbies[code];
}

function getLobbyList(){
  return Object.values(lobbies)
    .filter(l=>Object.keys(l.players).length>0) // only lobbies with at least 1 player
    .map(l=>({
      code:l.code, count:Object.keys(l.players).length, max:LOBBY_MAX,
      players:Object.values(l.players).map(p=>({name:p.name,avatar:p.avatar}))
    }));
}

function findAvailableLobby(){
  for(const l of Object.values(lobbies)) if(Object.keys(l.players).length<LOBBY_MAX) return l;
  return createLobby();
}

function assignSeat(lobby){
  for(let i=0;i<8;i++) if(!lobby.seats[i]) return i;
  return -1;
}

function randomName(){ return WORD_LIST[Math.floor(Math.random()*WORD_LIST.length)]; }

function sanitizeName(name){
  if(!name||!name.trim()) return randomName();
  let n=name.trim().replace(/[<>&"']/g,'').substring(0,14);
  return n||randomName();
}

function getLobbyState(lobby){
  return {
    code:lobby.code,
    players:Object.values(lobby.players).map(p=>({id:p.id,name:p.name,avatar:p.avatar,seat:p.seat})),
    count:Object.keys(lobby.players).length
  };
}

function isBanned(sid,code){
  const b=kickBans[sid];if(!b||!b[code])return false;
  if(Date.now()>b[code]){delete b[code];return false;}
  return true;
}
function banLeft(sid,code){ return Math.max(0,(kickBans[sid]?.[code]||0)-Date.now()); }

// Clean empty lobbies every minute
setInterval(()=>{
  for(const code of Object.keys(lobbies)){
    const l=lobbies[code];
    if(Object.keys(l.players).length===0&&Date.now()-l.createdAt>30000) delete lobbies[code];
  }
},60000);

io.on('connection',(socket)=>{
  let curLobby=null, curPlayer=null;

  socket.emit('lobbyList',getLobbyList());
  socket.on('getLobbyList',()=>socket.emit('lobbyList',getLobbyList()));

  socket.on('joinRandom',({name,avatar})=>doJoin(findAvailableLobby(),name,avatar));

  socket.on('joinByCode',({code,name,avatar})=>{
    const uCode=(code||'').toUpperCase().trim();
    const lobby=lobbies[uCode];
    if(!lobby){socket.emit('joinError',{message:'Room not found.'});return;}
    if(Object.keys(lobby.players).length>=LOBBY_MAX){socket.emit('joinError',{message:'Room is full! Try again.'});return;}
    if(isBanned(socket.id,uCode)){
      const mins=Math.ceil(banLeft(socket.id,uCode)/60000);
      socket.emit('joinError',{message:`You were kicked. Wait ${mins} min${mins!==1?'s':''} to rejoin.`});return;
    }
    doJoin(lobby,name,avatar);
  });

  function doJoin(lobby,name,avatar){
    if(isBanned(socket.id,lobby.code)){
      const mins=Math.ceil(banLeft(socket.id,lobby.code)/60000);
      socket.emit('joinError',{message:`You were kicked. Wait ${mins} min${mins!==1?'s':''} to rejoin.`});return;
    }
    // Already in a lobby? leave first silently
    if(curLobby&&curPlayer) doRemove(socket.id,curLobby,'left',true);

    const cleanName=sanitizeName(name);
    const seat=assignSeat(lobby);
    if(seat===-1){socket.emit('joinError',{message:'No seats available.'});return;}

    curLobby=lobby; curPlayer={id:socket.id,name:cleanName,avatar:avatar||{},seat};
    lobby.players[socket.id]=curPlayer;
    lobby.seats[seat]=socket.id;
    socket.join(lobby.code);

    socket.emit('joined',{playerId:socket.id,seat,lobbyState:getLobbyState(lobby),code:lobby.code});
    socket.to(lobby.code).emit('playerJoined',{
      player:{id:socket.id,name:cleanName,avatar:curPlayer.avatar,seat},
      message:`${cleanName} joined the lobby`
    });
    io.emit('lobbyList',getLobbyList());
  }

  socket.on('chat',({message})=>{
    if(!curLobby||!curPlayer)return;
    const msg=(message||'').trim().substring(0,200);
    if(!msg)return;
    io.to(curLobby.code).emit('chat',{senderId:socket.id,senderName:curPlayer.name,message:msg});
  });

  socket.on('voteKick',({targetId})=>{
    if(!curLobby||!curPlayer)return;
    if(targetId===socket.id)return;
    const lobby=curLobby;
    if(!lobby.players[targetId])return;

    if(!lobby.votes[targetId]) lobby.votes[targetId]=new Set();
    // Prevent double-voting
    if(lobby.votes[targetId].has(socket.id)) return;
    lobby.votes[targetId].add(socket.id);

    const targetName=lobby.players[targetId]?.name||'Unknown';
    const voterName=curPlayer.name;
    const playerCount=Object.keys(lobby.players).length;
    const voteCount=lobby.votes[targetId].size;

    // Vote threshold — minimum 2 votes always required, scales with player count
    // With 2 players: need 2 votes (both must agree — effectively impossible to kick alone)
    // With 3-4 players: need 2 votes
    // With 5+: need majority of others
    let needed;
    if(playerCount<=2) needed=2;         // both players must vote — 1 person CANNOT kick alone
    else if(playerCount<=4) needed=2;
    else needed=Math.ceil((playerCount-1)/2);
    // DO NOT clamp — we want 2-player lobbies to genuinely need 2 votes

    io.to(lobby.code).emit('systemMessage',{
      text:`${voterName} voted to kick ${targetName} (${voteCount}/${needed})`,type:'vote'
    });

    if(voteCount>=needed){
      // Ban first
      if(!kickBans[targetId]) kickBans[targetId]={};
      kickBans[targetId][lobby.code]=Date.now()+KICK_BAN_MS;

      // Notify the kicked player BEFORE removing them from lobby socket room
      const tSock=io.sockets.sockets.get(targetId);
      if(tSock) tSock.emit('kicked',{lobbyCode:lobby.code});

      // Broadcast kick message to all including the kicked player (they're still in the room socket)
      io.to(lobby.code).emit('systemMessage',{text:`${targetName} was kicked`,type:'kick'});

      // Now remove from lobby state and socket room
      doRemove(targetId,lobby,'kicked',false);
      delete lobby.votes[targetId];
    }
  });

  socket.on('leave',()=>{
    if(curLobby&&curPlayer){
      doRemove(socket.id,curLobby,'left',false);
      curLobby=null;curPlayer=null;
      socket.emit('leftLobby');
      socket.emit('lobbyList',getLobbyList());
    }
  });

  socket.on('disconnect',()=>{
    // Tab close, browser close, network drop — always show leave in chat
    if(curLobby&&curPlayer) doRemove(socket.id,curLobby,'left',false);
  });

  function doRemove(playerId,lobby,reason,silent){
    const player=lobby.players[playerId];
    if(!player)return;
    const name=player.name;
    if(player.seat!==undefined) lobby.seats[player.seat]=null;
    delete lobby.players[playerId];
    delete lobby.votes[playerId];
    for(const vs of Object.values(lobby.votes)) vs.delete(playerId);
    const tSock=io.sockets.sockets.get(playerId);
    if(tSock) tSock.leave(lobby.code);
    if(!silent){
      io.to(lobby.code).emit('playerLeft',{playerId,playerName:name,reason,lobbyState:getLobbyState(lobby)});
    }
    // Delete lobby immediately if empty so it never shows in list
    if(Object.keys(lobby.players).length===0){
      delete lobbies[lobby.code];
    }
    io.emit('lobbyList',getLobbyList());
  }
});

const PORT=process.env.PORT||3000;
server.listen(PORT,()=>console.log(`CouchGame running on http://localhost:${PORT}`));
