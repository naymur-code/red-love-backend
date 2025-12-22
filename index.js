const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const express = require('express')
const cors = require('cors')
require('dotenv').config();
const stripe = require('stripe')(process.env.STRIPE_KEY);
const crypto = require('crypto')

const port = 3000;
const app = express();
app.use(cors());
app.use(express.json())

// firebase admin code
const admin = require("firebase-admin");
const decoded = Buffer.from(process.env.FB_SERVICE_KEY, 'base64').toString('utf8')
const serviceAccount = JSON.parse(decoded);
admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
});

// medelware
const verifyFBToken = async (req, res, next) => {
    const token = req.headers.authorization
    if (!token) {
        return res.status(401).send({ message: 'unauthorize access!' })
    }

    try {
        const idToken = token.split(' ')[1]
        const decoded = await admin.auth().verifyIdToken(idToken)
        // console.log('decoded info', decoded);
        req.decoded_email = decoded.email;
        next()
    }
    catch (error) {
        return res.status(401).send({ message: 'unauthorize access!' })

    }
}


const uri = `mongodb+srv://${process.env.USER}:${process.env.PASS}@cluster0.cyslekw.mongodb.net/?appName=Cluster0`;

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    }
});

async function run() {
    try {
        // Connect the client to the server	(optional starting in v4.7)
        await client.connect();
        // Send a ping to confirm a successful connection

        const database = client.db('red-loveDB')
        const userCollection = database.collection('users')
        const donationRequestCollection = database.collection('donation-request')
        const paymentCollection = database.collection('payments')

        app.post("/users", async (req, res) => {
            const userInfo = req.body;
            userInfo.createAt = new Date();
            const result = await userCollection.insertOne(userInfo);
            res.send(result);
            console.log(userInfo);
        });

        app.get('/users', verifyFBToken, async (req, res) => {
            const result = await userCollection.find().toArray()
            res.send(result)
        })

        // edit status
        app.patch('/update/users/status', verifyFBToken, async (req, res) => {
            const { email, status } = req.query;
            const query = { email: email }
            const updateStatus = {
                $set: {
                    status: status

                }
            }
            const result = await userCollection.updateOne(query, updateStatus)
            res.send(result)
        })

        // find user for email query
        app.get("/users/role/:email", async (req, res) => {
            const { email } = req.params;
            const query = { email: email }
            const result = await userCollection.findOne(query)
            res.send(result)

        });

        // donation request data
        app.post('/request', verifyFBToken, async (req, res) => {
            const data = req.body
            const result = await donationRequestCollection.insertOne(data)
            res.send(result)
        })

        // pagenation
        app.get('/request', verifyFBToken, async (req, res) => {
            const email = req.decoded_email
            const size = Number(req.query.size)
            const page = Number(req.query.page)
            const query = {
                requestEmail: email
            };
            const result = await donationRequestCollection.find(query).limit(size).skip(size * page).toArray()
            // total count
            const totalRequest = await donationRequestCollection.countDocuments(query)
            res.send({ request: result, totalRequest })
        })

        app.get('/request', verifyFBToken, async (req, res) => {
    const page = parseInt(req.query.page);
    const size = parseInt(req.query.size);

    const query = { email: req.user.email };

    const requests = await donationRequestCollection
        .find(query)
        .sort({ createdAt: -1 }) // ✅ newest first
        .skip(page * size)
        .limit(size)
        .toArray();

    const totalRequest = await donationRequestCollection.countDocuments(query);

    res.send({ request: requests, totalRequest });
});
        // pending request
        app.get('/pending-request', verifyFBToken, async (req, res) => {
            const query = { donation_status: 'pending' }

            console.log(query);
            const result = await donationRequestCollection.find(query).toArray()
            res.send(result)
        })

        // all request
        app.get('/all-request', verifyFBToken, async (req, res) => {
            const query = {}
            const result = await donationRequestCollection.find(query).toArray()
            res.send(result)
        })



        app.get('/view-details/:id', verifyFBToken, async (req, res) => {
            const { id } = req.params;
            const query = { _id: new ObjectId(id) };
            const result = await donationRequestCollection.findOne(query);
            res.send(result)
        })

        app.patch('/donation-request/:id', verifyFBToken, async (req, res) => {
            const { id } = req.params;
            const query = { _id: new ObjectId(id) };

            const update = {
                $set: {
                    donation_status: 'inprogress',
                }
            };

            const result = await donationRequestCollection.updateOne(query, update);
            res.send(result)
        })



        // payment===============
        app.post('/create-payment-checkout', async (req, res) => {
            const { donateAmount, email, name } = req.body
            const amount = parseInt(donateAmount) * 100
            const session = await stripe.checkout.sessions.create({
                line_items: [
                    {
                        price_data: {
                            currency: 'usd',
                            unit_amount: amount,
                            product_data: {
                                name: 'Please Donate '
                            }

                        },
                        quantity: 1,
                    },
                ],
                mode: 'payment',
                metadata: {
                    donorName: name,


                },
                customer_email: email,
                success_url: `${process.env.SITE_DOMAIN}/payment-success?session_id={CHECKOUT_SESSION_ID}`,
                cancel_url: `${process.env.SITE_DOMAIN}/payment-cancelled`

            });
            res.send({ url: session.url })

        })

        app.post('/success-payment', async (req, res) => {
            const { session_id } = req.query
            const session = await stripe.checkout.sessions.retrieve(
                session_id
            );
            const transactionId = session.payment_intent;

            if (session.payment_status == 'paid') {
                const paymentInfo = {
                    amount: session.amount_total / 100,
                    currency: session.currency,
                    donor_email: session.customer_email,
                    transactionId,
                    payment_status: session.payment_status,
                    paidAt: new Date()
                }
                const result = await paymentCollection.insertOne(paymentInfo)
                res.send(result)
            }
        })

        // search request
        app.get('/search-request', verifyFBToken, async (req, res) => {
            const { district, upazila, bloodGroup } = req.query;
            const query = {}

            if (!query) {
                return
            }

            if (bloodGroup) {
                const fixed = bloodGroup.replace(/ /g, "+").trim()
                query.bloodGroup = fixed
            }

            if (district) {
                query.district = district
            }
            if (upazila) {
                query.upazila = upazila
            }

            const result = await donationRequestCollection.find(query).toArray()
            res.send(result)
        })


        await client.db("admin").command({ ping: 1 });
        console.log("Pinged your deployment. You successfully connected to MongoDB!");
    } finally {
        // Ensures that the client will close when you finish/error
        // await client.close();
    }
}
run().catch(console.dir);

app.get('/', (req, res) => {
    res.send('hello world')
})

app.listen(port, () => {
    console.log(`server running in ${port}`);
})