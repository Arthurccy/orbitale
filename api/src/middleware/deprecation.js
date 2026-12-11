// Annonce de dépréciation d'une version (S5) : chaque réponse, erreurs comprises, porte
//   Deprecation (RFC 9745) : depuis quand la version est dépréciée ;
//   Sunset (RFC 8594)      : la date à laquelle elle sera retirée ;
//   Link successor-version : où migrer.
// Link est complété et non remplacé : il cohabite avec rel="next" de la pagination (voir link.js).
import { addLink } from '../link.js';

export const deprecated = ({ since, sunset, successor }) => (req, res, next) => {
  res.set('Deprecation', `@${Math.floor(since.getTime() / 1000)}`);
  res.set('Sunset', sunset.toUTCString());
  addLink(res, `<${successor}>; rel="successor-version"`);
  next();
};
